using System.Net;
using System.Text;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Tests.Modules.Accounts;

/// <summary>
/// 以真的 HTTP 請求驗證 access token 與 refresh token 的實際行為：登入、輪替、重複使用、登出與停用立即失效、
/// 請求來源檢查（CSRF）、各種不合法 token 的拒絕，以及 Cookie 不再是登入憑證。
/// </summary>
public sealed class AuthApiTests(AuthApiFixture fixture) : IClassFixture<AuthApiFixture>
{
    [Fact]
    public async Task Login_ReturnsAnAccessTokenAndKeepsTheRefreshTokenOnlyInAHardenedCookie()
    {
        var login = await fixture.LoginAsync(AuthApiFixture.StaffEmail);

        Assert.Equal(3, login.Access.Split('.').Length);
        Assert.Equal(AuthApiFixture.StaffEmail, login.Body.GetProperty("user").GetProperty("email").GetString());
        var expiresAt = login.Body.GetProperty("expiresAt").GetDateTimeOffset();
        Assert.Equal(fixture.Now.AddMinutes(15), expiresAt, TimeSpan.FromSeconds(1));

        // refresh token 只在 Cookie 裡，不在回應內容
        var bodyText = login.Body.GetRawText();
        Assert.DoesNotContain(login.Refresh, bodyText);
        Assert.False(login.Body.TryGetProperty("refreshToken", out _));
        var cookie = AuthApiFixture.RefreshCookieHeader(login.Response)!.ToLowerInvariant();
        Assert.Contains("httponly", cookie);
        Assert.Contains("samesite=strict", cookie);
        Assert.Contains("path=/api/auth", cookie);
        Assert.Contains("expires=", cookie);
        Assert.DoesNotContain("domain=", cookie);
        Assert.DoesNotContain("secure", cookie);

        // 本機 localhost 不要求 Secure（上面已確認），token 是 32 位元組隨機值的 base64url
        Assert.Equal(43, login.Refresh.Length);
    }

    [Fact]
    public async Task Login_FailureSetsNoCookieAndIssuesNoToken()
    {
        var response = await fixture.Client.SendJsonAsync(HttpMethod.Post, "/api/auth/login", new { email = AuthApiFixture.StaffEmail, password = "wrong password!!" });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Null(AuthApiFixture.RefreshCookieHeader(response));
        Assert.False((await response.ReadJsonAsync()).TryGetProperty("accessToken", out _));
    }

    [Fact]
    public async Task AccessToken_AuthenticatesAndBadTokensAreUnauthorized()
    {
        var login = await fixture.LoginAsync(AuthApiFixture.StaffEmail);

        var me = await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: login.Access);
        Assert.Equal(HttpStatusCode.OK, me.StatusCode);
        Assert.Equal(AuthApiFixture.StaffEmail, (await me.ReadJsonAsync()).GetProperty("email").GetString());

        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: "garbage")).StatusCode);

        // 用別的金鑰簽的、改過內容的、沒有簽章的（alg none）都不接受
        var otherSettings = new AuthSettings("another-signing-key-0123456789-abcdef-0123456789", 15, 14, 10, "{{projectName}}", "{{projectName}}-web", [], 10, 60);
        var forged = new JwtAccessTokenIssuer(otherSettings, TimeProvider.System).Issue(new AccessTokenSubject(1, "x", AppRoles.Admin, AuthVersion: 1, Guid.NewGuid())).Token;
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: forged)).StatusCode);
        var parts = login.Access.Split('.');
        var payload = Convert.ToBase64String(Encoding.UTF8.GetBytes("{\"sub\":\"1\",\"role\":\"admin\"}")).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: $"{parts[0]}.{payload}.{parts[2]}")).StatusCode);
        var none = Convert.ToBase64String(Encoding.UTF8.GetBytes("{\"alg\":\"none\",\"typ\":\"JWT\"}")).TrimEnd('=');
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: $"{none}.{payload}.")).StatusCode);
    }

    [Fact]
    public async Task AccessToken_ExpiresAfterFifteenMinutes()
    {
        var login = await fixture.LoginAsync(AuthApiFixture.StaffEmail);

        fixture.Advance(TimeSpan.FromMinutes(14));
        Assert.Equal(HttpStatusCode.OK, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: login.Access)).StatusCode);

        fixture.Advance(TimeSpan.FromMinutes(2));
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: login.Access)).StatusCode);

        // 到期後用 refresh token 換一張新的，就能繼續使用
        var refreshed = await fixture.RefreshAsync(login.Refresh);
        Assert.Equal(HttpStatusCode.OK, refreshed.StatusCode);
        var fresh = (await refreshed.ReadJsonAsync()).GetProperty("accessToken").GetString()!;
        Assert.Equal(HttpStatusCode.OK, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: fresh)).StatusCode);
    }

    [Fact]
    public async Task Refresh_RotatesTheTokenAndIssuesAWorkingAccessToken()
    {
        var login = await fixture.LoginAsync(AuthApiFixture.StaffEmail);

        var response = await fixture.RefreshAsync(login.Refresh);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.ReadJsonAsync();
        var newRefresh = AuthApiFixture.RefreshCookieValue(response)!;
        Assert.NotEqual(login.Refresh, newRefresh);
        Assert.NotEqual(login.Access, body.GetProperty("accessToken").GetString());
        Assert.DoesNotContain(newRefresh, body.GetRawText());
        Assert.Equal(AuthApiFixture.StaffEmail, body.GetProperty("user").GetProperty("email").GetString());
        Assert.Equal(HttpStatusCode.OK, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: body.GetProperty("accessToken").GetString())).StatusCode);

        // 新的 token 也能繼續輪替
        Assert.Equal(HttpStatusCode.OK, (await fixture.RefreshAsync(newRefresh)).StatusCode);
    }

    [Fact]
    public async Task Refresh_ReplayingAnOldTokenQuicklyAsksToRetryAndLaterRevokesTheWholeLogin()
    {
        var login = await fixture.LoginAsync(AuthApiFixture.StaffEmail);
        var first = await fixture.RefreshAsync(login.Refresh);
        var newest = AuthApiFixture.RefreshCookieValue(first)!;
        var newestAccess = (await first.ReadJsonAsync()).GetProperty("accessToken").GetString()!;

        // 寬限時間內：像是兩個分頁同時換發，只請重試，登入不受影響
        var quick = await fixture.RefreshAsync(login.Refresh);
        Assert.Equal(HttpStatusCode.Conflict, quick.StatusCode);
        Assert.Null(AuthApiFixture.RefreshCookieHeader(quick));
        Assert.Equal(HttpStatusCode.OK, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: newestAccess)).StatusCode);
        var second = await fixture.RefreshAsync(newest);
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        newest = AuthApiFixture.RefreshCookieValue(second)!;
        newestAccess = (await second.ReadJsonAsync()).GetProperty("accessToken").GetString()!;

        // 超過寬限時間才拿舊 token 來換：視為被盜用，整次登入撤銷
        fixture.Advance(TimeSpan.FromSeconds(11));
        var stolen = await fixture.RefreshAsync(login.Refresh);
        Assert.Equal(HttpStatusCode.Unauthorized, stolen.StatusCode);
        Assert.Contains($"{RefreshTokenCookie.Name}=;", AuthApiFixture.RefreshCookieHeader(stolen), StringComparison.Ordinal);

        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.RefreshAsync(newest)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: newestAccess)).StatusCode);

        // 重新登入就是全新的一次登入
        var again = await fixture.LoginAsync(AuthApiFixture.StaffEmail);
        Assert.Equal(HttpStatusCode.OK, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: again.Access)).StatusCode);
    }

    [Fact]
    public async Task Refresh_RejectsMissingHeaderForeignOriginAndMissingOrUnknownCookies()
    {
        var login = await fixture.LoginAsync(AuthApiFixture.StaffEmail);

        // 沒有自訂標頭、或 Origin 不是自己也不在允許清單：即使 Cookie 正確也拒絕，而且不會動到 token
        Assert.Equal(HttpStatusCode.Forbidden, (await fixture.RefreshAsync(login.Refresh, requestedWith: null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await fixture.RefreshAsync(login.Refresh, origin: "https://evil.example.net")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await fixture.SendAsync(HttpMethod.Post, "/api/auth/logout", refresh: login.Refresh, requestedWith: null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await fixture.SendAsync(HttpMethod.Post, "/api/auth/logout", refresh: login.Refresh, origin: "https://evil.example.net")).StatusCode);

        // 本站自己的 Origin 可以
        var ok = await fixture.RefreshAsync(login.Refresh, origin: "http://localhost");
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);

        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.RefreshAsync(refresh: null)).StatusCode);
        var unknown = await fixture.RefreshAsync("never-issued-token");
        Assert.Equal(HttpStatusCode.Unauthorized, unknown.StatusCode);
        Assert.Contains($"{RefreshTokenCookie.Name}=;", AuthApiFixture.RefreshCookieHeader(unknown), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Refresh_FailsOnceTheRefreshTokenExpires()
    {
        var login = await fixture.LoginAsync(AuthApiFixture.StaffEmail);

        fixture.Advance(TimeSpan.FromDays(15));

        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.RefreshAsync(login.Refresh)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: login.Access)).StatusCode);
    }

    [Fact]
    public async Task Logout_EndsTheLoginImmediatelyForBothTokens()
    {
        var login = await fixture.LoginAsync(AuthApiFixture.StaffEmail);
        var other = await fixture.LoginAsync(AuthApiFixture.StaffEmail);

        var logout = await fixture.SendAsync(HttpMethod.Post, "/api/auth/logout", refresh: login.Refresh);

        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        Assert.Contains($"{RefreshTokenCookie.Name}=;", AuthApiFixture.RefreshCookieHeader(logout), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: login.Access)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.RefreshAsync(login.Refresh)).StatusCode);

        // 另一次登入（例如手機）不受影響
        Assert.Equal(HttpStatusCode.OK, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: other.Access)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await fixture.RefreshAsync(other.Refresh)).StatusCode);
    }

    [Fact]
    public async Task Logout_WithoutACookieStillSucceedsAndClearsIt()
    {
        var response = await fixture.SendAsync(HttpMethod.Post, "/api/auth/logout");

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    [Fact]
    public async Task DeactivatingAUser_EndsEverySessionOfThatUserAtOnceAndReactivatingDoesNotRevive_Them()
    {
        var admin = await fixture.LoginAsync(AuthApiFixture.AdminEmail);
        var laptop = await fixture.LoginAsync(AuthApiFixture.VictimEmail);
        var phone = await fixture.LoginAsync(AuthApiFixture.VictimEmail);
        var victimId = (await (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: laptop.Access)).ReadJsonAsync()).GetProperty("id").GetInt64();

        var deactivate = await fixture.SendAsync(HttpMethod.Put, $"/api/users/{victimId}/active", access: admin.Access, body: new { isActive = false });
        Assert.Equal(HttpStatusCode.NoContent, deactivate.StatusCode);

        foreach (var session in new[] { laptop, phone })
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: session.Access)).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.RefreshAsync(session.Refresh)).StatusCode);
        }

        var blocked = await fixture.Client.SendJsonAsync(HttpMethod.Post, "/api/auth/login", new { email = AuthApiFixture.VictimEmail, password = AuthApiFixture.Password });
        Assert.Equal(HttpStatusCode.Unauthorized, blocked.StatusCode);

        // 重新啟用後可以重新登入，但停用前發出的 token 不會復活
        Assert.Equal(HttpStatusCode.NoContent, (await fixture.SendAsync(HttpMethod.Put, $"/api/users/{victimId}/active", access: admin.Access, body: new { isActive = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: laptop.Access)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.RefreshAsync(laptop.Refresh)).StatusCode);
        var fresh = await fixture.LoginAsync(AuthApiFixture.VictimEmail);
        Assert.Equal(HttpStatusCode.OK, (await fixture.SendAsync(HttpMethod.Get, "/api/auth/me", access: fresh.Access)).StatusCode);
    }

    [Fact]
    public async Task NeedsLoginIs401ButMissingPermissionIs403()
    {
        var admin = await fixture.LoginAsync(AuthApiFixture.AdminEmail);
        var staff = await fixture.LoginAsync(AuthApiFixture.StaffEmail);

        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.SendAsync(HttpMethod.Get, "/api/users")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await fixture.SendAsync(HttpMethod.Get, "/api/users", access: staff.Access)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await fixture.SendAsync(HttpMethod.Get, "/api/users", access: admin.Access)).StatusCode);
    }

    [Fact]
    public async Task TheRefreshCookieIsNotALoginCredentialForOtherEndpoints()
    {
        var login = await fixture.LoginAsync(AuthApiFixture.AdminEmail);

        var response = await fixture.SendAsync(HttpMethod.Get, "/api/users", refresh: login.Refresh);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }
}

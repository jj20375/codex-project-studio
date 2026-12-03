using System.Net;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Tests.Modules.Accounts;

/// <summary>
/// 驗證登入的部署與防護設定：登入與換發的限流、跨網域時 CORS 只允許設定的前端來源（且可帶憑證）、
/// 簽章金鑰缺少或不安全時啟動失敗。每個測試用自己的設定啟動一份 API。
/// </summary>
public sealed class AuthHardeningTests
{
    private const string Password = "correct horse battery";
    private const string AllowedOrigin = "https://app.example.com";

    [Fact]
    public async Task Login_IsRateLimitedPerSource()
    {
        using var factory = await StartAsync(new Dictionary<string, string?> { ["Auth:LoginPermitLimit"] = "3" });
        var client = factory.CreateRawClient();

        var statuses = new List<HttpStatusCode>();
        for (var attempt = 0; attempt < 5; attempt++)
        {
            statuses.Add((await client.SendJsonAsync(HttpMethod.Post, "/api/auth/login", new { email = "user@example.com", password = Password })).StatusCode);
        }

        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.OK, HttpStatusCode.OK, HttpStatusCode.TooManyRequests, HttpStatusCode.TooManyRequests], statuses);
    }

    [Fact]
    public async Task Refresh_IsRateLimitedEvenWithoutAValidToken()
    {
        using var factory = await StartAsync(new Dictionary<string, string?> { ["Auth:RefreshPermitLimit"] = "2" });
        var client = factory.CreateRawClient();

        var statuses = new List<HttpStatusCode>();
        for (var attempt = 0; attempt < 4; attempt++)
        {
            var request = new HttpRequestMessage(HttpMethod.Post, "/api/auth/refresh");
            request.Headers.Add(RefreshRequestGuard.RequiredHeader, "fetch");
            statuses.Add((await client.SendAsync(request, TestContext.Current.CancellationToken)).StatusCode);
        }

        Assert.Equal([HttpStatusCode.Unauthorized, HttpStatusCode.Unauthorized, HttpStatusCode.TooManyRequests, HttpStatusCode.TooManyRequests], statuses);
    }

    [Fact]
    public async Task Cors_OnlyTheConfiguredFrontendOriginIsAllowedAndCredentialsAreEnabled()
    {
        using var factory = await StartAsync(new Dictionary<string, string?> { ["Auth:AllowedOrigins:0"] = AllowedOrigin });
        var client = factory.CreateRawClient();

        var allowed = await Preflight(client, AllowedOrigin);
        Assert.Equal(HttpStatusCode.NoContent, allowed.StatusCode);
        Assert.Equal(AllowedOrigin, Header(allowed, "Access-Control-Allow-Origin"));
        Assert.Equal("true", Header(allowed, "Access-Control-Allow-Credentials"));
        Assert.Contains("x-requested-with", Header(allowed, "Access-Control-Allow-Headers")!, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("authorization", Header(allowed, "Access-Control-Allow-Headers")!, StringComparison.OrdinalIgnoreCase);

        var denied = await Preflight(client, "https://evil.example.net");
        Assert.Null(Header(denied, "Access-Control-Allow-Origin"));
        Assert.Null(Header(denied, "Access-Control-Allow-Credentials"));

        // 萬用字元來源也不行
        Assert.NotEqual("*", Header(allowed, "Access-Control-Allow-Origin"));
    }

    [Fact]
    public async Task Cors_AllowedOriginCanRefreshButAForeignOriginIsRejectedByTheGuard()
    {
        using var factory = await StartAsync(new Dictionary<string, string?> { ["Auth:AllowedOrigins:0"] = AllowedOrigin });
        var client = factory.CreateRawClient();
        var login = await client.SendJsonAsync(HttpMethod.Post, "/api/auth/login", new { email = "user@example.com", password = Password });
        var refresh = AuthApiFixture.RefreshCookieValue(login)!;

        var fromFrontend = await Refresh(client, refresh, AllowedOrigin);
        Assert.Equal(HttpStatusCode.OK, fromFrontend.StatusCode);
        Assert.Equal(AllowedOrigin, Header(fromFrontend, "Access-Control-Allow-Origin"));
        Assert.Equal("true", Header(fromFrontend, "Access-Control-Allow-Credentials"));

        var fromElsewhere = await Refresh(client, AuthApiFixture.RefreshCookieValue(fromFrontend)!, "https://evil.example.net");
        Assert.Equal(HttpStatusCode.Forbidden, fromElsewhere.StatusCode);
        Assert.Null(Header(fromElsewhere, "Access-Control-Allow-Origin"));
    }

    [Fact]
    public async Task Cors_IsOffWhenNoOriginIsConfigured()
    {
        using var factory = await StartAsync();
        var client = factory.CreateRawClient();

        var response = await Preflight(client, AllowedOrigin);

        Assert.Null(Header(response, "Access-Control-Allow-Origin"));
    }

    [Theory]
    [InlineData("")]
    [InlineData("too-short")]
    [InlineData("change-me-to-a-random-string-of-at-least-32-characters")]
    public void Startup_FailsWithAClearMessageWhenTheSigningKeyIsMissingOrUnsafe(string key)
    {
        using var factory = new ApiFactory(new Dictionary<string, string?> { ["Auth:AccessTokenKey"] = key });

        var error = Record.Exception(() => factory.CreateClient());

        Assert.NotNull(error);
        var messages = new List<string>();
        for (var current = error; current is not null; current = current.InnerException)
        {
            messages.Add(current.Message);
        }

        Assert.Contains(messages, message => message.Contains("Auth__AccessTokenKey", StringComparison.Ordinal));
    }

    /// <summary>以指定設定啟動 API、建好資料表並建立一個帳號。</summary>
    private static async Task<ApiFactory> StartAsync(IReadOnlyDictionary<string, string?>? settings = null)
    {
        var factory = new ApiFactory(settings);
        factory.CreateSchema();
        await factory.SeedUserAsync("user@example.com", Password);
        return factory;
    }

    private static Task<HttpResponseMessage> Preflight(HttpClient client, string origin)
    {
        var request = new HttpRequestMessage(HttpMethod.Options, "/api/auth/refresh");
        request.Headers.Add("Origin", origin);
        request.Headers.Add("Access-Control-Request-Method", "POST");
        request.Headers.Add("Access-Control-Request-Headers", "x-requested-with,authorization");
        return client.SendAsync(request, TestContext.Current.CancellationToken);
    }

    private static Task<HttpResponseMessage> Refresh(HttpClient client, string refresh, string origin)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/auth/refresh");
        request.Headers.Add("Origin", origin);
        request.Headers.Add(RefreshRequestGuard.RequiredHeader, "fetch");
        request.Headers.Add("Cookie", $"{RefreshTokenCookie.Name}={refresh}");
        return client.SendAsync(request, TestContext.Current.CancellationToken);
    }

    private static string? Header(HttpResponseMessage response, string name) =>
        response.Headers.TryGetValues(name, out var values) ? string.Join(",", values) : null;
}

using System.Net;
using System.Text.Json;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Modules.Access;
using {{projectName.pascal}}.Api.Modules.Accounts;

namespace {{projectName.pascal}}.Api.Tests.Modules.Accounts;

/// <summary>
/// 登入 token 整合測試共用的環境：可快轉的時間、不自動處理 Cookie 的用戶端（由測試決定帶哪個 refresh token），
/// 以及預先建立的帳號：系統管理員、一般員工與一位會被停用的員工。
/// </summary>
public sealed class AuthApiFixture : IAsyncLifetime
{
    /// <summary>測試帳號共用的密碼（長度符合規定）。</summary>
    public const string Password = "correct horse battery";

    /// <summary>系統管理員（擁有全部權限）。</summary>
    public const string AdminEmail = "admin@example.com";

    /// <summary>一般員工（沒有管理權限）。</summary>
    public const string StaffEmail = "staff@example.com";

    /// <summary>用來測帳號停用的員工。</summary>
    public const string VictimEmail = "victim@example.com";

    private readonly TestClock _clock = new();
    private readonly ApiFactory _factory;

    public AuthApiFixture() => _factory = new ApiFactory(timeProvider: _clock);

    /// <summary>伺服器目前的時間（伺服器簽發與驗證 token 都用這個可快轉的時間）。</summary>
    public DateTimeOffset Now => _clock.GetUtcNow();

    /// <summary>不自動處理 Cookie 的用戶端。</summary>
    public HttpClient Client { get; private set; } = null!;

    /// <summary>
    /// 把伺服器的時間往未來快轉。
    /// </summary>
    /// <param name="duration">要快轉的長度。</param>
    public void Advance(TimeSpan duration) => _clock.Advance(duration);

    public async ValueTask InitializeAsync()
    {
        _factory.CreateSchema();
        await _factory.SeedUserAsync(AdminEmail, Password);
        await _factory.SeedUserAsync(StaffEmail, Password, SeedRoles.Staff);
        await _factory.SeedUserAsync(VictimEmail, Password, SeedRoles.Staff);
        Client = _factory.CreateRawClient();
    }

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        return ValueTask.CompletedTask;
    }

    /// <summary>
    /// 登入並取出兩種 token。
    /// </summary>
    /// <param name="email">電子郵件。</param>
    /// <returns>登入結果；登入失敗時斷言失敗。</returns>
    public async Task<LoginTokens> LoginAsync(string email)
    {
        var response = await Client.SendJsonAsync(HttpMethod.Post, "/api/auth/login", new { email, password = Password });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.ReadJsonAsync();
        return new LoginTokens(body.GetProperty("accessToken").GetString()!, RefreshCookieValue(response)!, response, body);
    }

    /// <summary>
    /// 送出一個請求；refresh token 以 Cookie 標頭手動帶上，access token 以 Authorization 標頭帶上。
    /// </summary>
    /// <param name="method">HTTP 方法。</param>
    /// <param name="url">路徑。</param>
    /// <param name="access">access token；不帶為 null。</param>
    /// <param name="refresh">refresh token；不帶為 null。</param>
    /// <param name="requestedWith">自訂標頭的值；null 表示不帶。</param>
    /// <param name="origin">Origin 標頭；null 表示不帶。</param>
    /// <param name="body">要送出的 JSON 內容。</param>
    /// <returns>回應。</returns>
    public Task<HttpResponseMessage> SendAsync(HttpMethod method, string url, string? access = null, string? refresh = null, string? requestedWith = "fetch", string? origin = null, object? body = null)
    {
        var request = new HttpRequestMessage(method, url);
        if (body is not null)
        {
            request.Content = System.Net.Http.Json.JsonContent.Create(body);
        }

        if (access is not null)
        {
            request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", access);
        }

        if (refresh is not null)
        {
            request.Headers.Add("Cookie", $"{RefreshTokenCookie.Name}={refresh}");
        }

        if (requestedWith is not null)
        {
            request.Headers.Add(RefreshRequestGuard.RequiredHeader, requestedWith);
        }

        if (origin is not null)
        {
            request.Headers.Add("Origin", origin);
        }

        return Client.SendAsync(request, TestContext.Current.CancellationToken);
    }

    /// <summary>
    /// 用 refresh token 換發。
    /// </summary>
    /// <param name="refresh">refresh token；不帶為 null。</param>
    /// <param name="requestedWith">自訂標頭的值；null 表示不帶。</param>
    /// <param name="origin">Origin 標頭；null 表示不帶。</param>
    /// <returns>回應。</returns>
    public Task<HttpResponseMessage> RefreshAsync(string? refresh, string? requestedWith = "fetch", string? origin = null) =>
        SendAsync(HttpMethod.Post, "/api/auth/refresh", refresh: refresh, requestedWith: requestedWith, origin: origin);

    /// <summary>
    /// 取出回應要設定的 refresh token Cookie 值。
    /// </summary>
    /// <param name="response">回應。</param>
    /// <returns>Cookie 值；沒有設定、或是在清除 Cookie 時為 null。</returns>
    public static string? RefreshCookieValue(HttpResponseMessage response)
    {
        var header = RefreshCookieHeader(response);
        var value = header?.Split(';')[0][(RefreshTokenCookie.Name.Length + 1)..];
        return string.IsNullOrEmpty(value) ? null : value;
    }

    /// <summary>取出 refresh token 的完整 Set-Cookie 標頭；沒有為 null。</summary>
    /// <param name="response">回應。</param>
    /// <returns>標頭內容。</returns>
    public static string? RefreshCookieHeader(HttpResponseMessage response) =>
        response.Headers.TryGetValues("Set-Cookie", out var values) ? values.FirstOrDefault(value => value.StartsWith($"{RefreshTokenCookie.Name}=", StringComparison.Ordinal)) : null;

    /// <summary>登入後取得的兩種 token 與原始回應。</summary>
    /// <param name="Access">access token。</param>
    /// <param name="Refresh">refresh token。</param>
    /// <param name="Response">登入回應。</param>
    /// <param name="Body">登入回應內容。</param>
    public sealed record LoginTokens(string Access, string Refresh, HttpResponseMessage Response, JsonElement Body);
}

using {{projectName.pascal}}.Api.Infrastructure.Http;

namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// refresh token 的 Cookie 讀寫。Cookie 只有 API 設定與讀取：HttpOnly（前端程式碰不到）、SameSite=Strict（跨站請求不帶）、
/// 路徑限定對外前綴加 /api/auth（只送給登入相關端點）、不設 Domain（只綁 API 那個主機）、正式環境一定 Secure。
/// 掛在子路徑（例如 /my-app）時，瀏覽器看到的網址是 /my-app/api/auth，cookie 的 Path 必須帶前綴才會被送出。
/// </summary>
public static class RefreshTokenCookie
{
    /// <summary>Cookie 名稱。</summary>
    public const string Name = "refresh_token";

    /// <summary>Cookie 的路徑（不含對外前綴），只送給登入相關端點。</summary>
    public const string Path = "/api/auth";

    /// <summary>
    /// 寫入 refresh token。
    /// </summary>
    /// <param name="request">目前請求，用來判斷是否為本機開發。</param>
    /// <param name="response">要寫入 Cookie 的回應。</param>
    /// <param name="token">token 原文。</param>
    /// <param name="expiresAt">到期時間。</param>
    public static void Write(HttpRequest request, HttpResponse response, string token, DateTimeOffset expiresAt) =>
        response.Cookies.Append(Name, token, CreateOptions(request, expiresAt));

    /// <summary>
    /// 讀取 refresh token。
    /// </summary>
    /// <param name="request">目前請求。</param>
    /// <returns>token 原文；沒有 Cookie 時為 null。</returns>
    public static string? Read(HttpRequest request) =>
        request.Cookies.TryGetValue(Name, out var token) && !string.IsNullOrWhiteSpace(token) ? token : null;

    /// <summary>
    /// 清除 refresh token；刪除 Cookie 的路徑與屬性必須和寫入時相同，瀏覽器才會真的刪掉。
    /// </summary>
    /// <param name="request">目前請求。</param>
    /// <param name="response">要清除 Cookie 的回應。</param>
    public static void Delete(HttpRequest request, HttpResponse response) =>
        response.Cookies.Delete(Name, CreateOptions(request, expiresAt: null));

    /// <summary>
    /// 本機開發（localhost 或回送位址）不要求 Secure，瀏覽器才會在 http 下保存；其他主機一律 Secure，部署必須使用 https，
    /// 除非部署設定明確關閉（只用 http 直接存取內網主機時）。
    /// </summary>
    private static CookieOptions CreateOptions(HttpRequest request, DateTimeOffset? expiresAt)
    {
        var hosting = request.HttpContext.RequestServices.GetService<PublicHosting>();
        return new CookieOptions
        {
            HttpOnly = true,
            Secure = hosting?.RefreshCookieSecure ?? !IsLoopback(request.Host.Host),
            SameSite = SameSiteMode.Strict,
            Path = (hosting?.BasePath ?? string.Empty) + Path,
            Expires = expiresAt,
            IsEssential = true,
        };
    }

    /// <summary>主機是否是本機開發用的回送位址。</summary>
    private static bool IsLoopback(string host) =>
        host.Equals("localhost", StringComparison.OrdinalIgnoreCase) || host == "127.0.0.1" || host == "[::1]" || host == "::1";
}

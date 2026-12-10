namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 擋下跨站請求偽造（CSRF）：換發與登出靠 Cookie 驗證，所以除了 Cookie 的 SameSite=Strict，還要求自訂標頭，
/// 並檢查 Origin。瀏覽器的跨站請求無法加自訂標頭（需要先通過 CORS 預檢，而 CORS 只允許設定的前端來源），
/// 也無法偽造 Origin；沒有 Origin 的請求不是瀏覽器跨站發出的，放行。
/// </summary>
public static class RefreshRequestGuard
{
    /// <summary>必須帶的自訂標頭名稱，值不限但不可為空。</summary>
    public const string RequiredHeader = "X-Requested-With";

    /// <summary>
    /// 請求是否可以換發或登出。
    /// </summary>
    /// <param name="request">目前請求。</param>
    /// <param name="settings">登入設定，提供允許的前端來源。</param>
    /// <returns>可以時為 true。</returns>
    public static bool IsAllowed(HttpRequest request, AuthSettings settings)
    {
        if (string.IsNullOrWhiteSpace(request.Headers[RequiredHeader]))
        {
            return false;
        }

        var origin = request.Headers.Origin.ToString();
        if (string.IsNullOrEmpty(origin))
        {
            return true;
        }

        var own = $"{request.Scheme}://{request.Host}";
        return string.Equals(origin.TrimEnd('/'), own, StringComparison.OrdinalIgnoreCase)
            || settings.AllowedOrigins.Contains(origin.TrimEnd('/'), StringComparer.OrdinalIgnoreCase);
    }
}

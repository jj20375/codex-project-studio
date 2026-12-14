namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 登入相關設定：access token 的簽章金鑰與時效、refresh token 的時效、允許的前端來源、登入限流。
/// 金鑰是秘密，只放環境變數檔（<c>Auth__AccessTokenKey</c>），其餘可以放設定檔或環境變數。
/// </summary>
/// <param name="AccessTokenKey">簽章 access token 的金鑰，至少 32 字元；換掉金鑰會讓所有已發出的 access token 失效。</param>
/// <param name="AccessTokenMinutes">access token 的有效分鐘數，預設 15；越短，權限變更與登出之外的洩漏風險越小。</param>
/// <param name="RefreshTokenDays">refresh token 的有效天數，預設 14；每次換發都重新計算。</param>
/// <param name="ReuseGraceSeconds">舊 refresh token 被用過之後，這段秒數內再收到視為多個分頁同時換發，只回請重試；超過才當成被盜用並撤銷整串。</param>
/// <param name="Issuer">access token 的發行者。</param>
/// <param name="Audience">access token 的對象。</param>
/// <param name="AllowedOrigins">允許呼叫 API 的前端來源（含通訊協定與主機，例如 https://app.example.com）；用於 CORS 與換發 refresh token 的來源檢查。同網域部署且沒有反向代理改寫主機時可以留空。</param>
/// <param name="LoginPermitLimit">同一個來源 IP 每分鐘最多幾次登入請求。</param>
/// <param name="RefreshPermitLimit">同一個來源 IP 每分鐘最多幾次換發請求。</param>
public sealed record AuthSettings(
    string AccessTokenKey,
    int AccessTokenMinutes,
    int RefreshTokenDays,
    int ReuseGraceSeconds,
    string Issuer,
    string Audience,
    IReadOnlyList<string> AllowedOrigins,
    int LoginPermitLimit,
    int RefreshPermitLimit)
{
    /// <summary>金鑰最短長度。</summary>
    public const int MinKeyLength = 32;

    /// <summary>
    /// 從設定讀取並驗證；缺少金鑰、金鑰太短或仍是範例值時，在啟動時立即失敗，避免用不安全的設定上線。
    /// </summary>
    /// <param name="configuration">應用程式設定的 <c>Auth</c> 區段。</param>
    /// <returns>登入設定。</returns>
    /// <exception cref="InvalidOperationException">設定缺少或不合法。</exception>
    public static AuthSettings FromConfiguration(IConfiguration configuration)
    {
        var section = configuration.GetSection("Auth");
        var key = section["AccessTokenKey"];
        if (string.IsNullOrWhiteSpace(key))
        {
            throw new InvalidOperationException("缺少登入簽章金鑰：請在 .env.development-api.local（部署時為 deploy/.env.<環境>）設定 Auth__AccessTokenKey，至少 32 字元的隨機字串，範例見 .env.development-api.local.example");
        }

        if (key.Length < MinKeyLength || key.StartsWith("change-me", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException($"Auth__AccessTokenKey 至少要 {MinKeyLength} 字元，且不能使用範例值；請產生新的隨機字串");
        }

        var settings = new AuthSettings(
            key,
            section.GetValue("AccessTokenMinutes", 15),
            section.GetValue("RefreshTokenDays", 14),
            section.GetValue("ReuseGraceSeconds", 10),
            section["Issuer"] ?? "{{projectName}}",
            section["Audience"] ?? "{{projectName}}-web",
            [.. (section.GetSection("AllowedOrigins").Get<string[]>() ?? []).Select(origin => origin.TrimEnd('/'))],
            section.GetValue("LoginPermitLimit", 10),
            section.GetValue("RefreshPermitLimit", 60));
        if (settings.AccessTokenMinutes is < 1 or > 120 || settings.RefreshTokenDays is < 1 or > 90 || settings.ReuseGraceSeconds is < 0 or > 120 || settings.LoginPermitLimit < 1 || settings.RefreshPermitLimit < 1)
        {
            throw new InvalidOperationException("Auth 設定的數值超出允許範圍：AccessTokenMinutes 1–120、RefreshTokenDays 1–90、ReuseGraceSeconds 0–120、限流次數至少 1");
        }

        return settings;
    }
}

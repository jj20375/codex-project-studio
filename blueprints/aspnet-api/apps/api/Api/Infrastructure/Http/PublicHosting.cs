using System.Text.RegularExpressions;
using Microsoft.AspNetCore.HttpOverrides;

namespace {{projectName.pascal}}.Api.Infrastructure.Http;

/// <summary>
/// 對外部署的設定（<c>App</c> 區段）：對外路徑前綴、refresh cookie 是否只走 HTTPS，以及是否採信反向代理帶的使用者 IP。
/// 部署時由 deploy/.env.&lt;環境&gt; 帶入（OUTER_BASE_PATH、REFRESH_COOKIE_SECURE）；本機開發全部留空即可。
/// </summary>
/// <param name="BasePath">對外路徑前綴，例如 /my-app；空字串代表掛在網域根目錄。前端建置與 cookie 的 Path 用同一個值。</param>
/// <param name="RefreshCookieSecure">refresh cookie 是否加 Secure；null 代表自動（本機位址不加，其他一律加）。</param>
/// <param name="TrustForwardedHeaders">是否採信 X-Forwarded-For 作為使用者 IP；只在 API 不對外、只由自己的 nginx 轉送時開啟。</param>
public sealed partial record PublicHosting(string BasePath, bool? RefreshCookieSecure, bool TrustForwardedHeaders)
{
    /// <summary>
    /// 從設定讀取並驗證；前綴格式錯誤時在啟動時立即失敗，避免使用者登入後一換頁就被登出才發現。
    /// </summary>
    /// <param name="configuration">應用程式設定的 <c>App</c> 區段。</param>
    /// <returns>部署設定。</returns>
    /// <exception cref="InvalidOperationException">前綴或布林值格式錯誤。</exception>
    public static PublicHosting FromConfiguration(IConfiguration configuration)
    {
        var section = configuration.GetSection("App");
        var basePath = section["PublicBasePath"] ?? string.Empty;
        if (basePath.Length > 0 && !BasePathPattern().IsMatch(basePath))
        {
            throw new InvalidOperationException("App__PublicBasePath（OUTER_BASE_PATH）須留空，或是以 / 開頭、由小寫英數、連字號或底線組成、不含結尾斜線的路徑，例如 /my-app");
        }

        return new PublicHosting(basePath, ParseBool(section["RefreshCookieSecure"], "App__RefreshCookieSecure"), ParseBool(section["TrustForwardedHeaders"], "App__TrustForwardedHeaders") ?? false);
    }

    /// <summary>
    /// 解析可留空的布林設定。
    /// </summary>
    /// <param name="value">設定值。</param>
    /// <param name="name">設定名稱，用於錯誤訊息。</param>
    /// <returns>留空時為 null。</returns>
    /// <exception cref="InvalidOperationException">不是 true 或 false。</exception>
    private static bool? ParseBool(string? value, string name)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        return bool.TryParse(value, out var parsed) ? parsed : throw new InvalidOperationException($"{name} 只能是 true、false 或留空");
    }

    /// <summary>對外路徑前綴的格式。</summary>
    [GeneratedRegex("^(?:/[a-z0-9_-]+)+$")]
    private static partial Regex BasePathPattern();
}

/// <summary>
/// 註冊與啟用對外部署設定。
/// </summary>
public static class PublicHostingRegistration
{
    /// <summary>
    /// 讀取 <c>App</c> 區段並註冊 <see cref="PublicHosting"/>。
    /// </summary>
    /// <param name="services">服務集合。</param>
    /// <param name="configuration">應用程式設定。</param>
    /// <returns>同一個服務集合，方便串接。</returns>
    public static IServiceCollection AddPublicHosting(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddSingleton(PublicHosting.FromConfiguration(configuration));
        return services;
    }

    /// <summary>
    /// 有設定時以 X-Forwarded-For 取代連線來源 IP，登入限流與稽核紀錄才拿得到使用者的真實 IP。
    /// API 容器不對外，只有同一個 compose 的 nginx 連得到，由 nginx 決定哪個 IP 可信，所以這裡不限制代理位址；
    /// 必須在限流與驗證之前啟用。
    /// </summary>
    /// <param name="app">應用程式。</param>
    /// <returns>同一個應用程式，方便串接。</returns>
    public static WebApplication UsePublicHosting(this WebApplication app)
    {
        if (!app.Services.GetRequiredService<PublicHosting>().TrustForwardedHeaders)
        {
            return app;
        }

        var options = new ForwardedHeadersOptions { ForwardedHeaders = ForwardedHeaders.XForwardedFor, ForwardLimit = 1 };
        options.KnownIPNetworks.Clear();
        options.KnownProxies.Clear();
        app.UseForwardedHeaders(options);
        return app;
    }
}

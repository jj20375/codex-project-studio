using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;

namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 註冊員工登入（Cookie）、權限政策與登入限流。
/// 預設所有端點都要登入，公開端點必須明確標記 <c>[AllowAnonymous]</c>，避免新端點忘了加權限就對外開放。
/// </summary>
public static class AuthRegistration
{
    /// <summary>登入端點使用的限流政策名稱。</summary>
    public const string LoginRateLimit = "login";

    /// <summary>
    /// 註冊驗證、授權與登入限流。
    /// </summary>
    /// <param name="services">服務集合。</param>
    /// <param name="configuration">應用程式設定；<c>DataProtection:KeysPath</c> 指定金鑰資料夾。</param>
    /// <returns>同一個服務集合，方便串接。</returns>
    public static IServiceCollection AddAppAuth(this IServiceCollection services, IConfiguration configuration)
    {
        // Cookie 以 Data Protection 金鑰加密；容器部署須把金鑰放在持久化的位置，否則重啟後所有人都會被登出
        var dataProtection = services.AddDataProtection();
        var keysPath = configuration["DataProtection:KeysPath"];
        if (!string.IsNullOrWhiteSpace(keysPath))
        {
            dataProtection.PersistKeysToFileSystem(new DirectoryInfo(keysPath));
        }

        services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
            .AddCookie(options =>
            {
                options.Cookie.Name = "app_auth";
                options.Cookie.HttpOnly = true;
                // Strict 讓其他網站發出的請求不帶 Cookie，同源的前端不受影響，藉此擋下跨站請求偽造
                options.Cookie.SameSite = SameSiteMode.Strict;
                options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
                options.ExpireTimeSpan = TimeSpan.FromHours(8);
                options.SlidingExpiration = true;
                // API 不做頁面轉址：未登入回 401、權限不足回 403，由前端決定怎麼顯示
                options.Events.OnRedirectToLogin = context => WriteStatus(context, StatusCodes.Status401Unauthorized);
                options.Events.OnRedirectToAccessDenied = context => WriteStatus(context, StatusCodes.Status403Forbidden);
                options.Events.OnValidatePrincipal = ValidatePrincipalAsync;
            });

        services.AddAuthorizationBuilder()
            .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
            .AddPermissionPolicies();

        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            // 依來源 IP 限制嘗試次數，搭配帳號鎖定一起防止暴力猜密碼；部署在反向代理後面時須設定 ForwardedHeaders 才拿得到真實 IP
            options.AddPolicy(LoginRateLimit, context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
        });

        return services;
    }

    /// <summary>
    /// 每個權限註冊一個同名政策，允許擁有該權限的角色。
    /// </summary>
    /// <param name="builder">授權設定。</param>
    /// <returns>同一個授權設定，方便串接。</returns>
    private static AuthorizationBuilder AddPermissionPolicies(this AuthorizationBuilder builder)
    {
        foreach (var permission in Permissions.All)
        {
            var roles = AppRoles.RolesWith(permission);
            // 沒有任何角色擁有的權限仍要註冊，否則使用該政策的端點會在啟動後第一次請求時失敗
            builder.AddPolicy(permission, policy => policy.RequireAuthenticatedUser().RequireAssertion(context => roles.Any(context.User.IsInRole)));
        }

        return builder;
    }

    /// <summary>
    /// 每次請求確認帳號仍啟用、安全戳記未變；失效時清除 Cookie，該請求視為未登入。
    /// </summary>
    /// <param name="context">Cookie 驗證內容。</param>
    /// <returns>非同步作業。</returns>
    private static async Task ValidatePrincipalAsync(CookieValidatePrincipalContext context)
    {
        var userId = context.Principal is null ? null : AuthClaims.UserId(context.Principal);
        var stamp = context.Principal?.FindFirst(AuthClaims.SecurityStamp)?.Value;
        var validator = context.HttpContext.RequestServices.GetRequiredService<IUserSessionValidator>();
        if (userId is null || stamp is null || !await validator.IsValidAsync(userId.Value, stamp, context.HttpContext.RequestAborted))
        {
            context.RejectPrincipal();
            await context.HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        }
    }

    /// <summary>
    /// 以狀態碼取代預設的頁面轉址。
    /// </summary>
    /// <param name="context">轉址事件內容。</param>
    /// <param name="statusCode">要回應的狀態碼。</param>
    /// <returns>已完成的作業。</returns>
    private static Task WriteStatus(RedirectContext<CookieAuthenticationOptions> context, int statusCode)
    {
        context.Response.StatusCode = statusCode;
        return Task.CompletedTask;
    }
}

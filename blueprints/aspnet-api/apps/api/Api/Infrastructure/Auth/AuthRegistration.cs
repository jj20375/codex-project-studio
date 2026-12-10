using System.Text;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.IdentityModel.Tokens;

namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 註冊登入（access token 驗證）、權限政策、限流與 CORS。
/// 預設所有端點都要登入，公開端點必須明確標記 <c>[AllowAnonymous]</c>，避免新端點忘了加權限就對外開放。
/// </summary>
public static class AuthRegistration
{
    /// <summary>登入端點使用的限流政策名稱。</summary>
    public const string LoginRateLimit = "login";

    /// <summary>換發 refresh token 的端點使用的限流政策名稱。</summary>
    public const string RefreshRateLimit = "refresh";

    /// <summary>
    /// 註冊驗證、授權、限流與 CORS。
    /// </summary>
    /// <param name="services">服務集合。</param>
    /// <param name="configuration">應用程式設定；<c>Auth</c> 區段見 <see cref="AuthSettings"/>。</param>
    /// <returns>同一個服務集合，方便串接。</returns>
    /// <exception cref="InvalidOperationException">登入設定缺少或不合法時，於啟動時立即失敗。</exception>
    public static IServiceCollection AddAppAuth(this IServiceCollection services, IConfiguration configuration)
    {
        var settings = AuthSettings.FromConfiguration(configuration);
        services.AddSingleton(settings);
        services.AddSingleton<IAccessTokenIssuer, JwtAccessTokenIssuer>();

        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer();
        services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme)
            .Configure<AuthSettings, TimeProvider>((options, authSettings, timeProvider) =>
            {
                // 宣告名稱用短名稱，不讓 .NET 把 sub、role 自動對應成長名稱
                options.MapInboundClaims = false;
                options.TimeProvider = timeProvider;
                options.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidateIssuer = true,
                    ValidIssuer = authSettings.Issuer,
                    ValidateAudience = true,
                    ValidAudience = authSettings.Audience,
                    ValidateIssuerSigningKey = true,
                    IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(authSettings.AccessTokenKey)),
                    ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
                    ValidateLifetime = true,
                    RequireExpirationTime = true,
                    // token 本來就短效，不再額外寬限
                    ClockSkew = TimeSpan.Zero,
                    // 用注入的時間來源判斷有效期間（測試可以快轉時間），行為與預設的有效期間驗證相同
                    LifetimeValidator = (notBefore, expires, _, _) =>
                    {
                        var now = timeProvider.GetUtcNow().UtcDateTime;
                        return (notBefore is null || notBefore <= now) && expires is { } end && end > now;
                    },
                    NameClaimType = AuthClaims.NameClaim,
                };
                options.Events = new JwtBearerEvents { OnTokenValidated = ValidateSessionAsync };
            });

        services.AddScoped<IAuthorizationHandler, PermissionAuthorizationHandler>();
        services.AddScoped<IDepartmentDirectory, NoDepartmentDirectory>();
        services.AddScoped<IAccessScopeResolver, AccessScopeResolver>();
        services.AddAuthorizationBuilder()
            .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
            .AddPermissionPolicies();

        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            // 依來源 IP 限制嘗試次數，搭配帳號鎖定一起防止暴力猜密碼；部署在反向代理後面時須設定 ForwardedHeaders 才拿得到真實 IP
            options.AddPolicy(LoginRateLimit, context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = settings.LoginPermitLimit, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
            options.AddPolicy(RefreshRateLimit, context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = settings.RefreshPermitLimit, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
        });

        if (settings.AllowedOrigins.Count > 0)
        {
            // 前端與 API 在不同子網域時才需要；只允許設定列出的來源，不使用萬用字元（帶憑證的請求也不允許萬用字元）
            services.AddCors(options => options.AddDefaultPolicy(policy => policy
                .WithOrigins([.. settings.AllowedOrigins])
                .AllowCredentials()
                .WithHeaders("Content-Type", "Authorization", RefreshRequestGuard.RequiredHeader)
                .WithMethods("GET", "POST", "PUT", "DELETE")));
        }

        return services;
    }

    /// <summary>
    /// 依正確的順序啟用 CORS（有設定允許來源時）、驗證、授權與限流。
    /// </summary>
    /// <param name="app">應用程式。</param>
    /// <returns>同一個應用程式，方便串接。</returns>
    public static WebApplication UseAppAuth(this WebApplication app)
    {
        if (app.Services.GetRequiredService<AuthSettings>().AllowedOrigins.Count > 0)
        {
            app.UseCors();
        }

        app.UseAuthentication();
        app.UseAuthorization();
        app.UseRateLimiter();
        return app;
    }

    /// <summary>
    /// 每個權限註冊一個同名政策；是否擁有權限由 <see cref="PermissionAuthorizationHandler"/> 依資料庫判斷。
    /// </summary>
    /// <param name="builder">授權設定。</param>
    /// <returns>同一個授權設定，方便串接。</returns>
    private static AuthorizationBuilder AddPermissionPolicies(this AuthorizationBuilder builder)
    {
        foreach (var permission in PermissionCatalog.All)
        {
            builder.AddPolicy(permission.Code, policy => policy.RequireAuthenticatedUser().AddRequirements(new PermissionRequirement(permission.Code)));
        }

        return builder;
    }

    /// <summary>
    /// 每次請求確認帳號仍啟用、授權版本未變、這次登入沒有被撤銷；失效時該請求視為未登入（401）。
    /// </summary>
    /// <param name="context">token 驗證內容。</param>
    /// <returns>非同步作業。</returns>
    private static async Task ValidateSessionAsync(TokenValidatedContext context)
    {
        var principal = context.Principal;
        var userId = principal is null ? null : AuthClaims.UserId(principal);
        var version = principal is null ? null : AuthClaims.AuthVersion(principal);
        var session = principal is null ? null : AuthClaims.SessionId(principal);
        var validator = context.HttpContext.RequestServices.GetRequiredService<IUserSessionValidator>();
        if (userId is null || version is null || session is null || !await validator.IsValidAsync(userId.Value, version.Value, session.Value, context.HttpContext.RequestAborted))
        {
            context.Fail("登入已失效");
        }
    }
}

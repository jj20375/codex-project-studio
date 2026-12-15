using Microsoft.AspNetCore.Identity;

namespace {{projectName.pascal}}.Api.Infrastructure;

/// <summary>
/// 集中註冊各業務模組的 Service 與 Repository；新增模組時在標記上方加入（studio new 會自動插入）。
/// 帳號、角色權限與稽核是基礎模組，一定存在；可勾選的能力（多組織、部門樹…）以 <see cref="IAppModule"/> 自動註冊。
/// 模組型別以相對命名空間（Modules.&lt;功能&gt;）書寫，不靠 using，插入時才不會打亂 using 排序。
/// </summary>
public static class ModuleRegistration
{
    /// <summary>
    /// 註冊全部業務模組。
    /// </summary>
    /// <param name="services">服務集合。</param>
    /// <returns>同一個服務集合，方便串接。</returns>
    public static IServiceCollection AddModules(this IServiceCollection services)
    {
        services.AddSingleton<IPasswordHasher<Modules.Accounts.Data.UserEntity>, PasswordHasher<Modules.Accounts.Data.UserEntity>>();
        services.AddScoped<Modules.Accounts.Data.IUserRepository, Modules.Accounts.Data.UserRepository>();
        services.AddScoped<Modules.Accounts.Data.IRefreshTokenRepository, Modules.Accounts.Data.RefreshTokenRepository>();
        services.AddScoped<Modules.Accounts.AccountsService>();
        services.AddScoped<Modules.Accounts.AuthSessionService>();
        // 登入有效性（帳號啟用、授權版本、登入未撤銷）的檢查由帳號模組實作，基礎設施只依賴介面
        services.AddScoped<Auth.IUserSessionValidator>(provider => provider.GetRequiredService<Modules.Accounts.AccountsService>());
        services.AddScoped<Modules.Access.Data.IAccessRepository, Modules.Access.Data.AccessRepository>();
        services.AddScoped<Auth.IAccessEvaluator, Modules.Access.AccessEvaluator>();
        services.AddScoped<Modules.Access.AccessService>();
        services.AddScoped<Modules.Access.RoleSeeder>();
        services.AddScoped<Modules.Audit.IAuditTrail, Modules.Audit.Data.AuditTrail>();
        services.AddScoped<Modules.Audit.Data.IAuditLogRepository, Modules.Audit.Data.AuditLogRepository>();
        services.AddScoped<Modules.Audit.AuditService>();
        services.AddScoped<Modules.Status.Data.IStatusRepository, Modules.Status.Data.StatusRepository>();
        services.AddScoped<Modules.Status.StatusService>();
        // 沒有勾選即時推送能力時，推送是空動作；勾選後由 SignalR 實作取代
        services.AddSingleton<Realtime.IRealtimePush, Realtime.NoRealtimePush>();
        // studio:module-services

        // 勾選的能力各自帶著 IAppModule 入口，加入專案即自動註冊；放在最後，模組可以取代上面的預設實作
        foreach (var module in AppTypes.Discover<IAppModule>())
        {
            module.Register(services);
        }

        return services;
    }

    /// <summary>
    /// 對應各能力模組在 Controller 以外的端點（例如即時推送的 Hub）。
    /// </summary>
    /// <param name="app">應用程式。</param>
    /// <returns>同一個應用程式，方便串接。</returns>
    public static WebApplication MapModules(this WebApplication app)
    {
        foreach (var module in AppTypes.Discover<IAppModule>())
        {
            module.MapEndpoints(app);
        }

        return app;
    }
}

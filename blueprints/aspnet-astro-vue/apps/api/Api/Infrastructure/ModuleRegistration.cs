using Microsoft.AspNetCore.Identity;

namespace {{projectName.pascal}}.Api.Infrastructure;

/// <summary>
/// 集中註冊各業務模組的 Service 與 Repository；新增模組時在標記上方加入（studio new 會自動插入）。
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
        services.AddScoped<Modules.Status.Data.IStatusRepository, Modules.Status.Data.StatusRepository>();
        services.AddScoped<Modules.Status.StatusService>();
        // studio:module-services
        return services;
    }
}

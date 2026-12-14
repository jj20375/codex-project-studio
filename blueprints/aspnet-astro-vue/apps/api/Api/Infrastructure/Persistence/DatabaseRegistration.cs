using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using {{projectName.pascal}}.Api.Infrastructure.Transactions;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 註冊 MariaDB 連線；連線字串只來自環境變數或環境變數檔（ConnectionStrings__Default），不寫在設定檔。
/// </summary>
public static class DatabaseRegistration
{
    /// <summary>
    /// 以設定中的連線字串與 MariaDB 版本註冊 <see cref="AppDbContext"/>。
    /// </summary>
    /// <param name="services">服務集合。</param>
    /// <param name="configuration">應用程式設定。</param>
    /// <returns>同一個服務集合，方便串接。</returns>
    /// <exception cref="InvalidOperationException">缺少連線字串或版本格式錯誤時，於啟動時立即失敗，避免執行到一半才發現。</exception>
    public static IServiceCollection AddDatabase(this IServiceCollection services, IConfiguration configuration)
    {
        var connectionString = configuration.GetConnectionString("Default");
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            throw new InvalidOperationException("缺少資料庫連線字串：請在 .env.development-api.local（部署時為 deploy/.env.<環境>）設定 ConnectionStrings__Default，範例見 .env.development-api.local.example");
        }

        if (!Version.TryParse(configuration["Database:ServerVersion"], out var version))
        {
            throw new InvalidOperationException("Database:ServerVersion 必須是版本號，例如 11.4.0");
        }

        // 指定版本而不自動偵測，啟動與產生 migration 時不需要先連上資料庫
        // 模組以 DI 註冊的攔截器（例如多組織自動填入與保護 tenant_id）一併套用
        services.AddDbContext<AppDbContext>((provider, options) => options
            .UseMySql(connectionString, new MariaDbServerVersion(version))
            .AddInterceptors(provider.GetServices<IInterceptor>()));
        // 租戶只來自已驗證的登入；沒有啟用多組織時永遠是 null
        services.AddHttpContextAccessor();
        services.AddScoped<Tenancy.ICurrentTenant, Tenancy.ClaimsCurrentTenant>();
        // 建立／更新時間、操作者與軟刪除欄位在儲存時統一寫入，Service 不手動設定
        services.AddScoped<IInterceptor, AuditStampInterceptor>();
        // 同一個請求的 Repository 共用同一個 DbContext，交易單元讓它們的寫入一起提交或一起還原
        services.AddScoped<IUnitOfWork, EfUnitOfWork>();
        return services;
    }
}

using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using {{projectName.pascal}}.Api.Infrastructure.Transactions;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 註冊資料庫連線；資料庫種類由建案時選的實作決定（<see cref="IDatabaseDialect"/>），連線設定只來自環境變數或環境變數檔，不寫在設定檔。
/// </summary>
public static class DatabaseRegistration
{
    /// <summary>
    /// 以設定中的連線資訊與專案的資料庫實作註冊 <see cref="AppDbContext"/>。
    /// </summary>
    /// <param name="services">服務集合。</param>
    /// <param name="configuration">應用程式設定。</param>
    /// <returns>同一個服務集合，方便串接。</returns>
    /// <exception cref="InvalidOperationException">缺少連線設定時，於啟動時立即失敗，避免執行到一半才發現。</exception>
    public static IServiceCollection AddDatabase(this IServiceCollection services, IConfiguration configuration)
    {
        DatabaseDialects.EnsureConfigured(configuration);

        // 資料庫實作與連線字串在第一次建立 DbContext 時才決定：啟動與產生 migration 都不需要先連上資料庫
        // 模組以 DI 註冊的攔截器（例如多組織自動填入與保護 tenant_id）一併套用
        services.AddDbContext<AppDbContext>((provider, options) =>
        {
            var dialect = DatabaseDialects.Resolve(configuration);
            dialect.Configure(options, DatabaseDialects.ConnectionString(configuration, dialect), configuration);
            options.AddInterceptors(provider.GetServices<IInterceptor>());
        });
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

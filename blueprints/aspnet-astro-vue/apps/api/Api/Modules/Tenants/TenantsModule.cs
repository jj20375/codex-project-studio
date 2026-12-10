using Microsoft.EntityFrameworkCore.Diagnostics;
using {{projectName.pascal}}.Api.Infrastructure;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;
using {{projectName.pascal}}.Api.Modules.Tenants.Data;

namespace {{projectName.pascal}}.Api.Modules.Tenants;

/// <summary>
/// 多公司／多組織能力的入口：註冊租戶管理、寫入時的租戶保護、token 的租戶宣告、租戶停用限制與權限上限。
/// 資料模型的 tenant_id 與查詢過濾由 <see cref="TenantModelContributor"/> 自動套用。
/// </summary>
public sealed class TenantsModule : IAppModule
{
    /// <inheritdoc />
    public void Register(IServiceCollection services)
    {
        services.AddScoped<ITenantRepository, TenantRepository>();
        services.AddScoped<TenantsService>();
        services.AddScoped<ITenantProvisioner>(provider => provider.GetRequiredService<TenantsService>());
        services.AddScoped<IInterceptor, TenantSaveInterceptor>();
        services.AddScoped<IAccessTokenClaimSource, TenantClaimSource>();
        services.AddScoped<IAccountGate, TenantAccountGate>();
        services.AddScoped<IAccessAdjuster, TenantAccessAdjuster>();
    }
}

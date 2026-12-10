using Microsoft.Extensions.DependencyInjection.Extensions;
using {{projectName.pascal}}.Api.Infrastructure;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Modules.Departments.Data;

namespace {{projectName.pascal}}.Api.Modules.Departments;

/// <summary>
/// 部門樹能力的入口：註冊部門管理，並以真正的部門資料取代「沒有部門」的預設實作，讓 department／department_tree 資料範圍生效。
/// </summary>
public sealed class DepartmentsModule : IAppModule
{
    /// <inheritdoc />
    public void Register(IServiceCollection services)
    {
        services.AddScoped<IDepartmentRepository, DepartmentRepository>();
        services.AddScoped<DepartmentsService>();
        services.Replace(ServiceDescriptor.Scoped<IDepartmentDirectory, DepartmentDirectory>());
    }
}

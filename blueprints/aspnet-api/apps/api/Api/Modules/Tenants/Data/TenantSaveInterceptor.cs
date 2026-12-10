using System.Reflection;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.Tenants.Data;

/// <summary>
/// 寫入時自動填入目前租戶並禁止變更資料的所屬租戶；必須屬於租戶的資料在沒有租戶時拒絕寫入。
/// 租戶只來自已驗證的登入（或程式明確以 <see cref="ICurrentTenant.Use"/> 切換），不採信請求內容。
/// </summary>
/// <param name="currentTenant">目前的租戶。</param>
public sealed class TenantSaveInterceptor(ICurrentTenant currentTenant) : SaveChangesInterceptor
{
    /// <inheritdoc />
    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        Apply(eventData?.Context);
        return base.SavingChanges(eventData!, result);
    }

    /// <inheritdoc />
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
    {
        Apply(eventData?.Context);
        return base.SavingChangesAsync(eventData!, result, cancellationToken);
    }

    /// <summary>檢查並填入所有新增與修改中的租戶資料。</summary>
    private void Apply(DbContext? context)
    {
        if (context is null)
        {
            return;
        }

        foreach (var entry in context.ChangeTracker.Entries())
        {
            if (entry.State is not (EntityState.Added or EntityState.Modified)
                || entry.Metadata.ClrType.GetCustomAttribute<TenantScopedAttribute>() is not { } scoped)
            {
                continue;
            }

            var property = entry.Property(TenantModelContributor.TenantProperty);
            if (entry.State == EntityState.Modified)
            {
                if (property.IsModified && !Equals(property.OriginalValue, property.CurrentValue))
                {
                    throw new InvalidOperationException($"不能變更資料（{entry.Metadata.GetTableName()}）所屬的租戶");
                }

                continue;
            }

            var tenant = currentTenant.TenantId;
            if (scoped.Scope == TenantScope.Required)
            {
                property.CurrentValue = tenant ?? throw new InvalidOperationException($"資料表 {entry.Metadata.GetTableName()} 必須屬於租戶，但目前沒有租戶");
            }
            else
            {
                property.CurrentValue = tenant;
            }
        }
    }
}

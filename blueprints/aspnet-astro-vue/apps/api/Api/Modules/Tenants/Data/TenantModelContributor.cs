using System.Linq.Expressions;
using System.Reflection;
using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.Tenants.Data;

/// <summary>
/// 替所有標記 <see cref="TenantScopedAttribute"/> 的資料表加上 tenant_id（外鍵到 tenants）與查詢過濾器：
/// 每次查詢只看得到目前租戶的資料（平台帳號只看得到平台層資料）。必須屬於租戶的表，唯一鍵與複合主鍵改成租戶內唯一。
/// 業務程式不需要處理 tenant_id；需要跨租戶查詢的地方（例如登入找帳號）必須明確呼叫 IgnoreQueryFilters 並說明原因。
/// </summary>
public sealed class TenantModelContributor : IModelContributor
{
    /// <summary>租戶欄位的屬性名稱（不出現在 Entity 類別上，資料庫欄位為 tenant_id）。</summary>
    public const string TenantProperty = "TenantId";

    /// <summary>EF.Property&lt;T&gt; 的定義，用來組出查詢過濾器。</summary>
    private static readonly MethodInfo _efProperty = typeof(EF).GetMethod(nameof(EF.Property))!;

    /// <inheritdoc />
    public void Apply(ModelBuilder modelBuilder, AppDbContext context)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        foreach (var entityType in modelBuilder.Model.GetEntityTypes().ToList())
        {
            if (entityType.ClrType.GetCustomAttribute<TenantScopedAttribute>() is not { } scoped)
            {
                continue;
            }

            var required = scoped.Scope == TenantScope.Required;
            var builder = modelBuilder.Entity(entityType.ClrType);
            builder.Property(required ? typeof(long) : typeof(long?), TenantProperty)
                .HasComment(required ? "所屬租戶" : "所屬租戶；平台層資料為空");
            builder.HasOne(typeof(TenantEntity)).WithMany().HasForeignKey(TenantProperty).OnDelete(DeleteBehavior.Restrict);
            // 與其他能力的過濾器（例如軟刪除）以 AND 合併，不互相覆蓋
            QueryFilters.Add(entityType, Filter(entityType.ClrType, required, context));
            if (!required)
            {
                continue;
            }

            foreach (var index in entityType.GetIndexes().Where(index => index.IsUnique).ToList())
            {
                var columns = index.Properties.Select(property => property.Name).ToList();
                entityType.RemoveIndex(index);
                builder.HasIndex([TenantProperty, .. columns]).IsUnique();
            }

            if (entityType.FindPrimaryKey() is { Properties.Count: > 1 } key)
            {
                builder.HasKey([TenantProperty, .. key.Properties.Select(property => property.Name)]);
            }
        }
    }

    /// <summary>
    /// 組出 <c>e =&gt; (long?)EF.Property(e, "TenantId") == context.CurrentTenantId</c>；引用資料庫內容的屬性，每次查詢讀到當下請求的租戶。
    /// </summary>
    private static LambdaExpression Filter(Type entity, bool required, AppDbContext context)
    {
        var parameter = Expression.Parameter(entity, "entity");
        Expression tenant = Expression.Call(_efProperty.MakeGenericMethod(required ? typeof(long) : typeof(long?)), parameter, Expression.Constant(TenantProperty));
        if (required)
        {
            tenant = Expression.Convert(tenant, typeof(long?));
        }

        var current = Expression.Property(Expression.Constant(context), nameof(AppDbContext.CurrentTenantId));
        return Expression.Lambda(Expression.Equal(tenant, current), parameter);
    }
}

using System.Linq.Expressions;
using System.Reflection;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 替實作 <see cref="IHasTimestamps"/>、<see cref="IHasActors"/>、<see cref="ISoftDeletable"/> 的資料表統一補上稽核欄位的資料庫註解，
/// 並對軟刪除的資料表加上「排除已刪除資料」的查詢過濾器；各 Entity 設定不必逐表重寫這些欄位。
/// </summary>
public sealed class AuditColumnsModelContributor : IModelContributor
{
    /// <summary>稽核欄位的屬性名稱與資料庫註解；Entity 設定已寫註解時保留原本的說明。</summary>
    private static readonly (string Property, string Comment)[] _comments =
    [
        (nameof(IHasTimestamps.CreatedAt), "建立時間（UTC）"),
        (nameof(IHasTimestamps.UpdatedAt), "最後更新時間（UTC）"),
        (nameof(IHasActors.CreatedBy), "建立者帳號；系統自動建立時為空"),
        (nameof(IHasActors.UpdatedBy), "最後更新者帳號；系統自動更新時為空"),
        (nameof(ISoftDeletable.DeletedAt), "刪除時間（UTC）；未刪除為空"),
        (nameof(ISoftDeletable.DeletedBy), "刪除者帳號；未刪除或系統自動刪除時為空"),
    ];

    /// <summary>EF.Property&lt;T&gt; 的定義，用來組出查詢過濾器。</summary>
    private static readonly MethodInfo _efProperty = typeof(EF).GetMethod(nameof(EF.Property))!;

    /// <inheritdoc />
    public void Apply(ModelBuilder modelBuilder, AppDbContext context)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        foreach (var entityType in modelBuilder.Model.GetEntityTypes().Where(type => type.BaseType is null).ToList())
        {
            foreach (var (name, comment) in _comments)
            {
                if (entityType.FindProperty(name) is { } property && string.IsNullOrWhiteSpace(property.GetComment()))
                {
                    property.SetComment(comment);
                }
            }

            if (typeof(ISoftDeletable).IsAssignableFrom(entityType.ClrType))
            {
                QueryFilters.Add(entityType, NotDeleted(entityType.ClrType));
            }
        }
    }

    /// <summary>組出 <c>e =&gt; EF.Property&lt;DateTime?&gt;(e, "DeletedAt") == null</c>。</summary>
    private static LambdaExpression NotDeleted(Type entity)
    {
        var parameter = Expression.Parameter(entity, "entity");
        var deletedAt = Expression.Call(_efProperty.MakeGenericMethod(typeof(DateTime?)), parameter, Expression.Constant(nameof(ISoftDeletable.DeletedAt)));
        return Expression.Lambda(Expression.Equal(deletedAt, Expression.Constant(null, typeof(DateTime?))), parameter);
    }
}

/// <summary>
/// 查詢過濾器的組合工具：EF Core 9 每張表只有一個過濾器，多個能力（例如多組織與軟刪除）都要加條件時以 AND 合併，不互相覆蓋。
/// </summary>
public static class QueryFilters
{
    /// <summary>
    /// 在既有的查詢過濾器上以 AND 加上新條件；沒有既有過濾器時直接設定。
    /// </summary>
    /// <param name="entityType">要加條件的資料表。</param>
    /// <param name="filter">新的條件，參數為該 Entity。</param>
    public static void Add(IMutableEntityType entityType, LambdaExpression filter)
    {
        ArgumentNullException.ThrowIfNull(entityType);
        ArgumentNullException.ThrowIfNull(filter);
        if (entityType.GetQueryFilter() is not { } existing)
        {
            entityType.SetQueryFilter(filter);
            return;
        }

        var parameter = existing.Parameters[0];
        var body = new ParameterReplacer(filter.Parameters[0], parameter).Visit(filter.Body);
        entityType.SetQueryFilter(Expression.Lambda(Expression.AndAlso(existing.Body, body), parameter));
    }

    /// <summary>把條件中的參數換成既有過濾器的參數，兩個條件才能合成同一個 lambda。</summary>
    /// <param name="from">要替換的參數。</param>
    /// <param name="to">替換後的參數。</param>
    private sealed class ParameterReplacer(ParameterExpression from, ParameterExpression to) : ExpressionVisitor
    {
        /// <inheritdoc />
        protected override Expression VisitParameter(ParameterExpression node) => node == from ? to : base.VisitParameter(node);
    }
}

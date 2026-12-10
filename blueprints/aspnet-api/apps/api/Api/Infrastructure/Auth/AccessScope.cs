namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 套用到查詢的資料範圍：已把部門範圍展開成部門識別碼，沒有部門時已退回 own。
/// </summary>
/// <param name="UserId">操作者。</param>
/// <param name="Scope">實際生效的範圍。</param>
/// <param name="DepartmentIds">department／department_tree 範圍可見的部門；其他範圍為空。</param>
public sealed record AccessScope(long UserId, DataScope Scope, IReadOnlySet<long> DepartmentIds);

/// <summary>
/// 依操作者的授權算出資料範圍；列表、明細、搜尋、匯出與統計都要用同一個結果，不可各自判斷。
/// </summary>
public interface IAccessScopeResolver
{
    /// <summary>
    /// 取得操作者的資料範圍。
    /// </summary>
    /// <param name="userId">操作者。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>資料範圍；帳號無效時只看得到自己的資料。</returns>
    Task<AccessScope> ResolveAsync(long userId, CancellationToken cancellationToken);
}

/// <summary>
/// 預設的資料範圍計算。
/// </summary>
/// <param name="access">有效授權。</param>
/// <param name="departments">部門資料。</param>
public sealed class AccessScopeResolver(IAccessEvaluator access, IDepartmentDirectory departments) : IAccessScopeResolver
{
    /// <inheritdoc />
    public async Task<AccessScope> ResolveAsync(long userId, CancellationToken cancellationToken)
    {
        var scope = (await access.GetAsync(userId, cancellationToken))?.DataScope ?? DataScope.Own;
        if (scope is DataScope.Own or DataScope.Tenant)
        {
            return new AccessScope(userId, scope, new HashSet<long>());
        }

        if (await departments.DepartmentOfAsync(userId, cancellationToken) is not { } department)
        {
            return new AccessScope(userId, DataScope.Own, new HashSet<long>());
        }

        var visible = scope == DataScope.Department ? new HashSet<long> { department } : await departments.SubtreeAsync(department, cancellationToken);
        return new AccessScope(userId, scope, visible);
    }
}

/// <summary>
/// 受資料範圍限制的業務資料：記錄建立或負責的人與所屬部門。
/// </summary>
public interface IScopedRecord
{
    /// <summary>建立或負責的帳號；own 範圍只看得到自己的資料。</summary>
    long OwnerUserId { get; }

    /// <summary>所屬部門；沒有部門的資料只有負責人與 tenant 範圍看得到。</summary>
    long? DepartmentId { get; }
}

/// <summary>
/// 套用資料範圍的查詢條件；子資源從業務根物件繼承可見性，先查根物件再查子資源。
/// </summary>
public static class ScopedRecords
{
    /// <summary>
    /// 只保留操作者看得到的資料，在資料庫查詢階段過濾。
    /// </summary>
    /// <typeparam name="T">業務資料。</typeparam>
    /// <param name="query">查詢。</param>
    /// <param name="scope">資料範圍。</param>
    /// <returns>過濾後的查詢。</returns>
    public static IQueryable<T> VisibleTo<T>(this IQueryable<T> query, AccessScope scope)
        where T : IScopedRecord
    {
        ArgumentNullException.ThrowIfNull(scope);
        if (scope.Scope == DataScope.Tenant)
        {
            return query;
        }

        var userId = scope.UserId;
        var departments = scope.DepartmentIds.ToArray();
        return departments.Length == 0
            ? query.Where(record => record.OwnerUserId == userId)
            : query.Where(record => record.OwnerUserId == userId || (record.DepartmentId != null && departments.Contains(record.DepartmentId.Value)));
    }

    /// <summary>
    /// 單筆資料是否在範圍內，供修改、刪除與附件下載前檢查。
    /// </summary>
    /// <param name="record">資料。</param>
    /// <param name="scope">資料範圍。</param>
    /// <returns>看得到時為 true。</returns>
    public static bool IsVisibleTo(this IScopedRecord record, AccessScope scope)
    {
        ArgumentNullException.ThrowIfNull(record);
        ArgumentNullException.ThrowIfNull(scope);
        return scope.Scope == DataScope.Tenant
            || record.OwnerUserId == scope.UserId
            || (record.DepartmentId is { } department && scope.DepartmentIds.Contains(department));
    }
}

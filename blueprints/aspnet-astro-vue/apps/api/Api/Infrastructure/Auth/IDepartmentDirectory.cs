namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 部門資料，供 department 與 department_tree 資料範圍使用；勾選部門樹能力時由該模組取代預設實作。
/// </summary>
public interface IDepartmentDirectory
{
    /// <summary>
    /// 帳號所屬部門。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>部門；沒有部門時為 null，部門範圍退回 own。</returns>
    Task<long?> DepartmentOfAsync(long userId, CancellationToken cancellationToken);

    /// <summary>
    /// 部門與所有下層部門。
    /// </summary>
    /// <param name="departmentId">部門。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>部門識別碼，包含自己。</returns>
    Task<IReadOnlySet<long>> SubtreeAsync(long departmentId, CancellationToken cancellationToken);
}

/// <summary>
/// 沒有部門樹能力時的預設：沒有任何部門，部門範圍一律退回 own。
/// </summary>
public sealed class NoDepartmentDirectory : IDepartmentDirectory
{
    /// <inheritdoc />
    public Task<long?> DepartmentOfAsync(long userId, CancellationToken cancellationToken) => Task.FromResult<long?>(null);

    /// <inheritdoc />
    public Task<IReadOnlySet<long>> SubtreeAsync(long departmentId, CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlySet<long>>(new HashSet<long> { departmentId });
}

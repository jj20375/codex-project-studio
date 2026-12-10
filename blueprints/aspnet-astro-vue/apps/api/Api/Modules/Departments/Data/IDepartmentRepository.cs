namespace {{projectName.pascal}}.Api.Modules.Departments.Data;

/// <summary>
/// 部門與帳號所屬部門的資料來源；只看目前租戶。
/// </summary>
public interface IDepartmentRepository
{
    /// <summary>
    /// 列出全部部門（不追蹤）。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>依建立順序排列的部門。</returns>
    Task<IReadOnlyList<DepartmentEntity>> ListAsync(CancellationToken cancellationToken);

    /// <summary>
    /// 找部門（追蹤）。
    /// </summary>
    /// <param name="departmentId">部門。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>部門；不存在時為 null。</returns>
    Task<DepartmentEntity?> FindAsync(long departmentId, CancellationToken cancellationToken);

    /// <summary>
    /// 同一上層內是否已有同名部門。
    /// </summary>
    /// <param name="parentId">上層部門。</param>
    /// <param name="name">名稱。</param>
    /// <param name="exceptDepartmentId">修改時排除的部門自己。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>已有同名部門時為 true。</returns>
    Task<bool> NameTakenAsync(long? parentId, string name, long? exceptDepartmentId, CancellationToken cancellationToken);

    /// <summary>
    /// 新增部門（尚未儲存）。
    /// </summary>
    /// <param name="department">部門。</param>
    void Add(DepartmentEntity department);

    /// <summary>
    /// 帳號所屬部門。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>部門；沒有部門或帳號不在目前租戶時為 null。</returns>
    Task<long?> DepartmentOfAsync(long userId, CancellationToken cancellationToken);

    /// <summary>
    /// 找目前租戶的帳號（追蹤），用來調整所屬部門。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>帳號；不存在時為 null。</returns>
    Task<Accounts.Data.UserEntity?> FindUserAsync(long userId, CancellationToken cancellationToken);

    /// <summary>
    /// 列出目前租戶帳號的所屬部門。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>帳號識別碼對應的部門。</returns>
    Task<IReadOnlyDictionary<long, long?>> UserDepartmentsAsync(CancellationToken cancellationToken);

    /// <summary>
    /// 儲存變更。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task SaveChangesAsync(CancellationToken cancellationToken);
}

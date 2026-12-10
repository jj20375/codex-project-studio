using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Modules.Accounts.Data;

namespace {{projectName.pascal}}.Api.Modules.Departments.Data;

/// <summary>
/// 以 EF Core 存取部門；租戶範圍由資料庫內容的查詢過濾器處理。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class DepartmentRepository(AppDbContext db) : IDepartmentRepository
{
    /// <inheritdoc />
    public async Task<IReadOnlyList<DepartmentEntity>> ListAsync(CancellationToken cancellationToken) =>
        await db.Set<DepartmentEntity>().AsNoTracking().OrderBy(department => department.Id).ToListAsync(cancellationToken);

    /// <inheritdoc />
    public Task<DepartmentEntity?> FindAsync(long departmentId, CancellationToken cancellationToken) =>
        db.Set<DepartmentEntity>().SingleOrDefaultAsync(department => department.Id == departmentId, cancellationToken);

    /// <inheritdoc />
    public Task<bool> NameTakenAsync(long? parentId, string name, long? exceptDepartmentId, CancellationToken cancellationToken) =>
        db.Set<DepartmentEntity>().AnyAsync(department => department.ParentId == parentId && department.Name == name && department.Id != exceptDepartmentId, cancellationToken);

    /// <inheritdoc />
    public void Add(DepartmentEntity department) => db.Set<DepartmentEntity>().Add(department);

    /// <inheritdoc />
    public Task<long?> DepartmentOfAsync(long userId, CancellationToken cancellationToken) =>
        db.Users.Where(user => user.Id == userId).Select(user => user.DepartmentId).SingleOrDefaultAsync(cancellationToken);

    /// <inheritdoc />
    public Task<UserEntity?> FindUserAsync(long userId, CancellationToken cancellationToken) =>
        db.Users.SingleOrDefaultAsync(user => user.Id == userId, cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyDictionary<long, long?>> UserDepartmentsAsync(CancellationToken cancellationToken) =>
        await db.Users.Select(user => new { user.Id, user.DepartmentId }).ToDictionaryAsync(user => user.Id, user => user.DepartmentId, cancellationToken);

    /// <inheritdoc />
    public Task SaveChangesAsync(CancellationToken cancellationToken) => db.SaveChangesAsync(cancellationToken);
}

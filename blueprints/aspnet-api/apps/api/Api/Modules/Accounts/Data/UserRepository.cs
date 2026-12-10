using Microsoft.EntityFrameworkCore;
using MySqlConnector;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.Accounts.Data;

/// <summary>
/// 以 EF Core 存取員工帳號資料表。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class UserRepository(AppDbContext db) : IUserRepository
{
    /// <inheritdoc />
    public Task<UserEntity?> FindByEmailAsync(string email, CancellationToken cancellationToken) =>
        db.Users.IgnoreQueryFilters().SingleOrDefaultAsync(user => user.Email == email, cancellationToken);

    /// <inheritdoc />
    public Task<UserEntity?> FindByIdAsync(long id, CancellationToken cancellationToken) =>
        db.Users.SingleOrDefaultAsync(user => user.Id == id, cancellationToken);

    /// <inheritdoc />
    public Task<UserEntity?> FindForSessionAsync(long id, CancellationToken cancellationToken) =>
        db.Users.IgnoreQueryFilters().AsNoTracking().SingleOrDefaultAsync(user => user.Id == id, cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyList<UserWithRole>> ListAsync(CancellationToken cancellationToken)
    {
        var rows = await (from user in db.Users.AsNoTracking()
                          join role in db.Roles on user.RoleId equals role.Id into roles
                          from role in roles.DefaultIfEmpty()
                          orderby user.Id
                          select new { user, RoleName = role == null ? null : role.Name }).ToListAsync(cancellationToken);
        return [.. rows.Select(row => new UserWithRole(row.user, row.RoleName))];
    }

    /// <inheritdoc />
    public Task<string?> RoleNameAsync(long roleId, CancellationToken cancellationToken) =>
        db.Roles.Where(role => role.Id == roleId).Select(role => role.Name).SingleOrDefaultAsync(cancellationToken);

    /// <inheritdoc />
    public async Task<bool> AddAsync(UserEntity user, CancellationToken cancellationToken)
    {
        db.Users.Add(user);
        try
        {
            await db.SaveChangesAsync(cancellationToken);
            return true;
        }
        catch (DbUpdateException error) when (error.InnerException is MySqlException { ErrorCode: MySqlErrorCode.DuplicateKeyEntry })
        {
            // Service 先查過但仍可能同時新增；交給唯一索引判定，並把失敗的實體移出追蹤
            db.Entry(user).State = EntityState.Detached;
            return false;
        }
    }

    /// <inheritdoc />
    public Task SaveChangesAsync(CancellationToken cancellationToken) => db.SaveChangesAsync(cancellationToken);
}

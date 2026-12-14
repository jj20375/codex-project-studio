using Microsoft.EntityFrameworkCore;
using MySqlConnector;
using {{projectName.pascal}}.Api.Infrastructure.Http;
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

    /// <summary>帳號列表可排序的欄位。</summary>
    private static readonly SortColumns<UserEntity> _sortColumns = new SortColumns<UserEntity>("id", defaultDesc: false)
        .Add("id", user => user.Id)
        .Add("email", user => user.Email)
        .Add("display_name", user => user.DisplayName)
        .Add("created_at", user => user.CreatedAt);

    /// <inheritdoc />
    public async Task<PagedResult<UserWithRole>> ListAsync(ListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var users = db.Users.AsNoTracking();
        if (query.Term is { } term)
        {
            users = users.Where(user => user.Email.Contains(term) || user.DisplayName.Contains(term));
        }

        var page = await _sortColumns.Apply(users, query).ThenBy(user => user.Id).ToPageAsync(query, cancellationToken);
        // 角色名稱只查這一頁用到的角色，不把排序與分頁搬到記憶體
        var roleIds = page.Items.Select(user => user.RoleId).OfType<long>().Distinct().ToList();
        var roles = await db.Roles.AsNoTracking().Where(role => roleIds.Contains(role.Id)).ToDictionaryAsync(role => role.Id, role => role.Name, cancellationToken);
        return page.Map(user => new UserWithRole(user, user.RoleId is { } id && roles.TryGetValue(id, out var name) ? name : null));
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

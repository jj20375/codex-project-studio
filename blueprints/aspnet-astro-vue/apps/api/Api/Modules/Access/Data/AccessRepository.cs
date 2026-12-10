using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Modules.Accounts.Data;

namespace {{projectName.pascal}}.Api.Modules.Access.Data;

/// <summary>
/// 以 EF Core 存取角色與授權；租戶範圍由資料庫內容的查詢過濾器處理。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class AccessRepository(AppDbContext db) : IAccessRepository
{
    /// <inheritdoc />
    public Task<AccessSubject?> FindSubjectAsync(long userId, CancellationToken cancellationToken) =>
        (from user in db.Users.IgnoreQueryFilters()
         join role in db.Roles.IgnoreQueryFilters() on user.RoleId equals role.Id into roles
         from role in roles.DefaultIfEmpty()
         where user.Id == userId
         select new AccessSubject(user.Id, user.IsActive, user.RoleId, role == null ? null : role.Name, role == null ? null : role.SeedKey, user.DataScope))
        .SingleOrDefaultAsync(cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyList<string>> RolePermissionCodesAsync(long roleId, CancellationToken cancellationToken) =>
        await db.RolePermissions.IgnoreQueryFilters().Where(permission => permission.RoleId == roleId).Select(permission => permission.PermissionCode).ToListAsync(cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyList<UserGrantEntity>> EffectiveGrantsAsync(long userId, DateTime now, CancellationToken cancellationToken) =>
        await db.UserGrants.IgnoreQueryFilters().AsNoTracking()
            .Where(grant => grant.UserId == userId && grant.RevokedAt == null && (grant.ExpiresAt == null || grant.ExpiresAt > now))
            .ToListAsync(cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyList<RoleSummary>> ListRolesAsync(CancellationToken cancellationToken)
    {
        var roles = await db.Roles.AsNoTracking().OrderBy(role => role.Id).ToListAsync(cancellationToken);
        var permissions = await db.RolePermissions.AsNoTracking().ToListAsync(cancellationToken);
        var counts = await db.Users.Where(user => user.RoleId != null).GroupBy(user => user.RoleId!.Value)
            .Select(group => new { RoleId = group.Key, Count = group.Count() }).ToDictionaryAsync(row => row.RoleId, row => row.Count, cancellationToken);
        return [.. roles.Select(role => new RoleSummary(
            role,
            [.. permissions.Where(permission => permission.RoleId == role.Id).Select(permission => permission.PermissionCode).Order(StringComparer.Ordinal)],
            counts.GetValueOrDefault(role.Id)))];
    }

    /// <inheritdoc />
    public Task<RoleEntity?> FindRoleAsync(long roleId, CancellationToken cancellationToken) =>
        db.Roles.SingleOrDefaultAsync(role => role.Id == roleId, cancellationToken);

    /// <inheritdoc />
    public Task<RoleEntity?> FindRoleBySeedKeyAsync(string seedKey, CancellationToken cancellationToken) =>
        db.Roles.SingleOrDefaultAsync(role => role.SeedKey == seedKey, cancellationToken);

    /// <inheritdoc />
    public Task<bool> RoleNameTakenAsync(string name, long? exceptRoleId, CancellationToken cancellationToken) =>
        db.Roles.AnyAsync(role => role.Name == name && role.Id != exceptRoleId, cancellationToken);

    /// <inheritdoc />
    public async Task AddRoleAsync(RoleEntity role, IEnumerable<string> permissionCodes, CancellationToken cancellationToken)
    {
        db.Roles.Add(role);
        await db.SaveChangesAsync(cancellationToken);
        db.RolePermissions.AddRange(permissionCodes.Select(code => new RolePermissionEntity { RoleId = role.Id, PermissionCode = code }));
    }

    /// <inheritdoc />
    public async Task ReplaceRolePermissionsAsync(long roleId, IReadOnlyCollection<string> permissionCodes, CancellationToken cancellationToken)
    {
        var current = await db.RolePermissions.Where(permission => permission.RoleId == roleId).ToListAsync(cancellationToken);
        db.RolePermissions.RemoveRange(current.Where(permission => !permissionCodes.Contains(permission.PermissionCode)));
        var kept = current.Select(permission => permission.PermissionCode).ToHashSet(StringComparer.Ordinal);
        db.RolePermissions.AddRange(permissionCodes.Where(code => !kept.Contains(code)).Select(code => new RolePermissionEntity { RoleId = roleId, PermissionCode = code }));
    }

    /// <inheritdoc />
    public void RemoveRole(RoleEntity role) => db.Roles.Remove(role);

    /// <inheritdoc />
    public Task<int> CountUsersWithRoleAsync(long roleId, CancellationToken cancellationToken) =>
        db.Users.CountAsync(user => user.RoleId == roleId, cancellationToken);

    /// <inheritdoc />
    public async Task BumpAuthVersionForRoleAsync(long roleId, CancellationToken cancellationToken)
    {
        foreach (var user in await db.Users.Where(user => user.RoleId == roleId).ToListAsync(cancellationToken))
        {
            user.AuthVersion++;
        }
    }

    /// <inheritdoc />
    public Task<UserEntity?> FindUserAsync(long userId, CancellationToken cancellationToken) =>
        db.Users.SingleOrDefaultAsync(user => user.Id == userId, cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyList<UserGrantEntity>> ListGrantsAsync(long userId, CancellationToken cancellationToken) =>
        await db.UserGrants.AsNoTracking().Where(grant => grant.UserId == userId).OrderByDescending(grant => grant.Id).ToListAsync(cancellationToken);

    /// <inheritdoc />
    public Task<UserGrantEntity?> FindGrantAsync(long userId, long grantId, CancellationToken cancellationToken) =>
        db.UserGrants.SingleOrDefaultAsync(grant => grant.Id == grantId && grant.UserId == userId, cancellationToken);

    /// <inheritdoc />
    public void AddGrant(UserGrantEntity grant) => db.UserGrants.Add(grant);

    /// <inheritdoc />
    public Task SaveChangesAsync(CancellationToken cancellationToken) => db.SaveChangesAsync(cancellationToken);
}

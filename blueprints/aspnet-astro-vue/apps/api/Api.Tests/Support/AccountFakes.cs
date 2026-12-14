using System.Security.Claims;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Modules.Accounts.Data;
using {{projectName.pascal}}.Api.Modules.Audit;

namespace {{projectName.pascal}}.Api.Tests;

/// <summary>
/// 單元測試用的固定角色：1 為系統管理員（全部權限），2 為一般員工（沒有權限）。
/// </summary>
internal static class TestRoles
{
    /// <summary>系統管理員角色。</summary>
    public const long Admin = 1;

    /// <summary>一般員工角色。</summary>
    public const long Staff = 2;

    /// <summary>
    /// 角色名稱。
    /// </summary>
    /// <param name="roleId">角色。</param>
    /// <returns>名稱；不存在的角色為 null。</returns>
    public static string? NameOf(long roleId) => roleId switch
    {
        Admin => "系統管理員",
        Staff => "一般員工",
        _ => null,
    };
}

/// <summary>
/// 以記憶體清單模擬帳號資料表，電子郵件唯一性與資料庫的唯一索引一致。
/// </summary>
/// <param name="users">帳號清單，測試可以直接修改。</param>
internal sealed class InMemoryUsers(List<UserEntity> users) : IUserRepository
{
    public Task<UserEntity?> FindByEmailAsync(string email, CancellationToken cancellationToken) =>
        Task.FromResult(users.SingleOrDefault(user => user.Email == email));

    public Task<UserEntity?> FindByIdAsync(long id, CancellationToken cancellationToken) =>
        Task.FromResult(users.SingleOrDefault(user => user.Id == id));

    public Task<UserEntity?> FindForSessionAsync(long id, CancellationToken cancellationToken) =>
        Task.FromResult(users.SingleOrDefault(user => user.Id == id));

    public Task<PagedResult<UserWithRole>> ListAsync(ListQuery query, CancellationToken cancellationToken)
    {
        var rows = users.Select(user => new UserWithRole(user, user.RoleId is { } id ? TestRoles.NameOf(id) : null)).ToList();
        return Task.FromResult(new PagedResult<UserWithRole>(rows.Count, query.Page, query.PageSize, [.. rows.Skip((query.Page - 1) * query.PageSize).Take(query.PageSize)]));
    }

    public Task<string?> RoleNameAsync(long roleId, CancellationToken cancellationToken) => Task.FromResult(TestRoles.NameOf(roleId));

    public Task<bool> AddAsync(UserEntity user, CancellationToken cancellationToken)
    {
        if (users.Any(existing => existing.Email == user.Email))
        {
            return Task.FromResult(false);
        }

        user.Id = users.Count + 1;
        users.Add(user);
        return Task.FromResult(true);
    }

    public Task SaveChangesAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}

/// <summary>
/// 依 <see cref="TestRoles"/> 計算權限的假實作：停用或不存在的帳號為 null。
/// </summary>
/// <param name="users">帳號清單。</param>
internal sealed class FakeAccessEvaluator(List<UserEntity> users) : IAccessEvaluator
{
    public Task<UserAccess?> GetAsync(long userId, CancellationToken cancellationToken)
    {
        var user = users.SingleOrDefault(candidate => candidate.Id == userId);
        if (user is not { IsActive: true })
        {
            return Task.FromResult<UserAccess?>(null);
        }

        var permissions = user.RoleId == TestRoles.Admin
            ? PermissionCatalog.TenantPermissions.Select(permission => permission.Code).ToHashSet(StringComparer.Ordinal)
            : new HashSet<string>(StringComparer.Ordinal);
        return Task.FromResult<UserAccess?>(new UserAccess(user.Id, user.RoleId, user.RoleId is { } id ? TestRoles.NameOf(id) : null, user.DataScope, permissions));
    }
}

/// <summary>記下寫入的稽核紀錄。</summary>
internal sealed class RecordingAuditTrail : IAuditTrail
{
    /// <summary>依序寫入的紀錄。</summary>
    public List<AuditEntry> Entries { get; } = [];

    public void Record(AuditEntry entry) => Entries.Add(entry);
}

/// <summary>可以切換是否允許登入的限制，模擬模組的登入限制（例如租戶停用）。</summary>
internal sealed class SwitchableGate : IAccountGate
{
    /// <summary>被擋下的帳號。</summary>
    public HashSet<long> Blocked { get; } = [];

    public Task<bool> AllowsAsync(long userId, CancellationToken cancellationToken) => Task.FromResult(!Blocked.Contains(userId));
}

/// <summary>固定加上一個宣告的來源，確認簽發時會帶上模組的宣告。</summary>
internal sealed class FixedClaimSource : IAccessTokenClaimSource
{
    public Task<IReadOnlyList<Claim>> ClaimsForAsync(long userId, CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyList<Claim>>([new Claim(AuthClaims.TenantClaim, "42")]);
}

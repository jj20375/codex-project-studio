using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Modules.Access.Data;

namespace {{projectName.pascal}}.Api.Modules.Access;

/// <summary>
/// 計算有效權限 =（（角色授權 ∪ 個人加權）− 個人禁止）∩ 權限目錄，再依序套用模組的調整（例如租戶權限上限）。
/// 預設的系統管理員角色永遠擁有全部租戶權限（不存在資料庫，新增權限時自動擁有），不能修改或刪除。
/// </summary>
/// <param name="repository">角色與授權資料。</param>
/// <param name="adjusters">模組的調整，依註冊順序套用。</param>
/// <param name="timeProvider">時間來源；判斷個人授權是否到期。</param>
public sealed class AccessEvaluator(IAccessRepository repository, IEnumerable<IAccessAdjuster> adjusters, TimeProvider timeProvider) : IAccessEvaluator
{
    /// <inheritdoc />
    public async Task<UserAccess?> GetAsync(long userId, CancellationToken cancellationToken)
    {
        var subject = await repository.FindSubjectAsync(userId, cancellationToken);
        if (subject is not { IsActive: true })
        {
            return null;
        }

        var catalog = PermissionCatalog.TenantPermissions.Select(permission => permission.Code).ToHashSet(StringComparer.Ordinal);
        var permissions = subject.RoleSeedKey == SeedRoles.Admin
            ? new HashSet<string>(catalog, StringComparer.Ordinal)
            : subject.RoleId is { } roleId
                ? (await repository.RolePermissionCodesAsync(roleId, cancellationToken)).ToHashSet(StringComparer.Ordinal)
                : new HashSet<string>(StringComparer.Ordinal);
        var grants = await repository.EffectiveGrantsAsync(userId, timeProvider.GetUtcNow().UtcDateTime, cancellationToken);
        permissions.UnionWith(grants.Where(grant => grant.Effect == GrantEffect.Grant).Select(grant => grant.PermissionCode));
        permissions.ExceptWith(grants.Where(grant => grant.Effect == GrantEffect.Deny).Select(grant => grant.PermissionCode));
        // 權限目錄已移除的代號不再生效，資料庫殘留的舊授權不會意外復活
        permissions.IntersectWith(catalog);

        var access = new UserAccess(subject.UserId, subject.RoleId, subject.RoleName, subject.DataScope, permissions);
        foreach (var adjuster in adjusters)
        {
            access = await adjuster.AdjustAsync(access, cancellationToken);
        }

        return access;
    }
}

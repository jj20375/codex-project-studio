using System.Globalization;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Transactions;
using {{projectName.pascal}}.Api.Modules.Access.Data;
using {{projectName.pascal}}.Api.Modules.Audit;

namespace {{projectName.pascal}}.Api.Modules.Access;

/// <summary>
/// 角色、帳號授權與個人加權／禁止的管理規則。所有授予都受委派限制：操作者不能給出自己沒有的權限或超過自己的資料範圍，
/// 不能調整自己的授權，也不能調整權限比自己大的帳號；每次異動都寫稽核紀錄並讓受影響帳號重新換發 token。
/// </summary>
/// <param name="repository">角色與授權資料。</param>
/// <param name="evaluator">有效權限。</param>
/// <param name="audit">稽核紀錄。</param>
/// <param name="unitOfWork">交易；資料與稽核紀錄一起提交。</param>
/// <param name="timeProvider">時間來源。</param>
public sealed class AccessService(IAccessRepository repository, IAccessEvaluator evaluator, IAuditTrail audit, IUnitOfWork unitOfWork, TimeProvider timeProvider)
{
    /// <summary>
    /// 列出可以放進角色的權限（不含平台層權限）。
    /// </summary>
    /// <returns>權限目錄。</returns>
    public static IReadOnlyList<PermissionResponse> ListPermissions() =>
        [.. PermissionCatalog.TenantPermissions.Select(permission => new PermissionResponse(permission.Code, permission.Resource, permission.ResourceName, permission.ActionName))];

    /// <summary>
    /// 列出目前租戶的角色。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>角色清單。</returns>
    public async Task<IReadOnlyList<RoleResponse>> ListRolesAsync(CancellationToken cancellationToken) =>
        [.. (await repository.ListRolesAsync(cancellationToken)).Select(summary => ToResponse(summary.Role, summary.PermissionCodes, summary.UserCount))];

    /// <summary>
    /// 新增角色。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="request">角色內容。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>新增結果。</returns>
    public async Task<AccessResult<RoleResponse>> CreateRoleAsync(Actor actor, SaveRoleRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var permissions = request.Permissions.Distinct(StringComparer.Ordinal).ToList();
        var check = await CheckPermissionsAsync(actor, permissions, permissions, cancellationToken);
        if (check.Outcome != AccessOutcome.Succeeded)
        {
            return check.As<RoleResponse>();
        }

        var name = request.Name.Trim();
        if (await repository.RoleNameTakenAsync(name, null, cancellationToken))
        {
            return new(AccessOutcome.Conflict, Message: "已有同名角色", ErrorCode: "role.name_taken");
        }

        var role = new RoleEntity { Name = name, Description = Clean(request.Description) };
        return await unitOfWork.ExecuteAsync(async () =>
        {
            await repository.AddRoleAsync(role, permissions, cancellationToken);
            audit.Record(new AuditEntry(actor, "role.create", "role", Id(role.Id), $"新增角色 {role.Name}", After: new { role.Name, Permissions = permissions }));
            await repository.SaveChangesAsync(cancellationToken);
            return new AccessResult<RoleResponse>(AccessOutcome.Succeeded, ToResponse(role, permissions, 0));
        }, cancellationToken);
    }

    /// <summary>
    /// 修改角色名稱、說明與權限；新增或移除的權限都必須是操作者自己擁有的權限。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="roleId">角色。</param>
    /// <param name="request">新的角色內容。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>修改結果。</returns>
    public async Task<AccessResult<RoleResponse>> UpdateRoleAsync(Actor actor, long roleId, SaveRoleRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var role = await repository.FindRoleAsync(roleId, cancellationToken);
        if (role is null)
        {
            return new(AccessOutcome.NotFound, Message: "找不到這個角色", ErrorCode: "role.not_found");
        }

        if (role.SeedKey == SeedRoles.Admin)
        {
            return new(AccessOutcome.Invalid, Message: "系統管理員角色不能修改", ErrorCode: "role.locked");
        }

        var before = (await repository.RolePermissionCodesAsync(roleId, cancellationToken)).ToHashSet(StringComparer.Ordinal);
        var after = request.Permissions.Distinct(StringComparer.Ordinal).ToList();
        var changed = before.ToHashSet(StringComparer.Ordinal);
        changed.SymmetricExceptWith(after);
        var check = await CheckPermissionsAsync(actor, after, changed, cancellationToken);
        if (check.Outcome != AccessOutcome.Succeeded)
        {
            return check.As<RoleResponse>();
        }

        var name = request.Name.Trim();
        if (await repository.RoleNameTakenAsync(name, roleId, cancellationToken))
        {
            return new(AccessOutcome.Conflict, Message: "已有同名角色", ErrorCode: "role.name_taken");
        }

        return await unitOfWork.ExecuteAsync(async () =>
        {
            var snapshot = new { role.Name, Permissions = before.Order(StringComparer.Ordinal).ToList() };
            role.Name = name;
            role.Description = Clean(request.Description);
            await repository.ReplaceRolePermissionsAsync(roleId, after, cancellationToken);
            if (changed.Count > 0)
            {
                await repository.BumpAuthVersionForRoleAsync(roleId, cancellationToken);
            }

            audit.Record(new AuditEntry(actor, "role.update", "role", Id(roleId), $"修改角色 {role.Name}", snapshot, new { role.Name, Permissions = after.Order(StringComparer.Ordinal).ToList() }));
            await repository.SaveChangesAsync(cancellationToken);
            return new AccessResult<RoleResponse>(AccessOutcome.Succeeded, ToResponse(role, after, await repository.CountUsersWithRoleAsync(roleId, cancellationToken)));
        }, cancellationToken);
    }

    /// <summary>
    /// 刪除沒有帳號使用的角色。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="roleId">角色。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>刪除結果。</returns>
    public async Task<AccessResult> DeleteRoleAsync(Actor actor, long roleId, CancellationToken cancellationToken)
    {
        var role = await repository.FindRoleAsync(roleId, cancellationToken);
        if (role is null)
        {
            return new(AccessOutcome.NotFound, "找不到這個角色", ErrorCode: "role.not_found");
        }

        if (role.SeedKey == SeedRoles.Admin)
        {
            return new(AccessOutcome.Invalid, "系統管理員角色不能刪除", ErrorCode: "role.locked");
        }

        var users = await repository.CountUsersWithRoleAsync(roleId, cancellationToken);
        if (users > 0)
        {
            return new(AccessOutcome.Conflict, $"還有 {users} 個帳號使用這個角色，請先改成其他角色", ErrorCode: "role.in_use");
        }

        return await unitOfWork.ExecuteAsync(async () =>
        {
            repository.RemoveRole(role);
            audit.Record(new AuditEntry(actor, "role.delete", "role", Id(roleId), $"刪除角色 {role.Name}", Before: new { role.Name }));
            await repository.SaveChangesAsync(cancellationToken);
            return AccessResult.Ok;
        }, cancellationToken);
    }

    /// <summary>
    /// 取得帳號的授權設定與合併後的有效權限。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>授權內容；帳號不在目前租戶時為 NotFound。</returns>
    public async Task<AccessResult<UserAccessResponse>> GetUserAccessAsync(long userId, CancellationToken cancellationToken)
    {
        var user = await repository.FindUserAsync(userId, cancellationToken);
        if (user is null)
        {
            return new(AccessOutcome.NotFound, Message: "找不到這個帳號", ErrorCode: "user.not_found");
        }

        var grants = await repository.ListGrantsAsync(userId, cancellationToken);
        var effective = await evaluator.GetAsync(userId, cancellationToken);
        var now = Now;
        return new(AccessOutcome.Succeeded, new UserAccessResponse(
            user.Id,
            user.Email,
            user.DisplayName,
            user.IsActive,
            user.RoleId,
            user.DataScope,
            [.. grants.Select(grant => new GrantResponse(grant.Id, grant.PermissionCode, grant.Effect, grant.Reason, grant.ExpiresAt, grant.RevokedAt, grant.CreatedAt, grant.IsEffectiveAt(now)))],
            [.. (effective?.Permissions ?? new HashSet<string>()).Order(StringComparer.Ordinal)]));
    }

    /// <summary>
    /// 確認操作者可以把角色與資料範圍指派給新帳號；新增帳號前呼叫。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="roleId">要指派的角色。</param>
    /// <param name="dataScope">要指派的資料範圍。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>可以指派時為成功。</returns>
    public async Task<AccessResult> CheckAssignmentAsync(Actor actor, long? roleId, DataScope dataScope, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        var mine = await evaluator.GetAsync(actor.UserId, cancellationToken);
        if (mine is null)
        {
            return new(AccessOutcome.Forbidden, "登入已失效", ErrorCode: "auth.session_expired");
        }

        if (dataScope > mine.DataScope)
        {
            return new(AccessOutcome.Forbidden, "不能指派比自己大的資料範圍", ErrorCode: "access.scope_exceeded");
        }

        if (roleId is not { } id)
        {
            return AccessResult.Ok;
        }

        var role = await repository.FindRoleAsync(id, cancellationToken);
        if (role is null)
        {
            return new(AccessOutcome.Invalid, "角色不存在", ErrorCode: "role.not_found");
        }

        var missing = (await RolePermissionsAsync(role, cancellationToken)).FirstOrDefault(code => !mine.Permissions.Contains(code));
        return missing is null ? AccessResult.Ok : new(AccessOutcome.Forbidden, $"這個角色含有您沒有的權限（{missing}），不能指派", ErrorCode: "access.permission_exceeded");
    }

    /// <summary>
    /// 確認操作者可以管理這個帳號（例如停用）：不能是自己，帳號的權限與資料範圍不能比操作者大。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="userId">目標帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>可以管理時為成功。</returns>
    public async Task<AccessResult> CheckManageUserAsync(Actor actor, long userId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        var user = await repository.FindUserAsync(userId, cancellationToken);
        if (user is null)
        {
            return new(AccessOutcome.NotFound, "找不到這個帳號", ErrorCode: "user.not_found");
        }

        var mine = await evaluator.GetAsync(actor.UserId, cancellationToken);
        return mine is null ? new(AccessOutcome.Forbidden, "登入已失效", ErrorCode: "auth.session_expired") : await CheckTargetAsync(actor, mine, userId, cancellationToken);
    }

    /// <summary>
    /// 調整帳號的角色與資料範圍。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="userId">目標帳號。</param>
    /// <param name="request">新的角色與資料範圍。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>調整後的授權內容。</returns>
    public async Task<AccessResult<UserAccessResponse>> UpdateUserAccessAsync(Actor actor, long userId, UpdateUserAccessRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var check = await CheckManageUserAsync(actor, userId, cancellationToken);
        if (check.Outcome == AccessOutcome.Succeeded)
        {
            check = await CheckAssignmentAsync(actor, request.RoleId, request.DataScope, cancellationToken);
        }

        if (check.Outcome != AccessOutcome.Succeeded)
        {
            return check.As<UserAccessResponse>();
        }

        var user = (await repository.FindUserAsync(userId, cancellationToken))!;
        await unitOfWork.ExecuteAsync(async () =>
        {
            var before = new { user.RoleId, user.DataScope };
            user.RoleId = request.RoleId;
            user.DataScope = request.DataScope;
            user.AuthVersion++;
            audit.Record(new AuditEntry(actor, "user_access.update", "user", Id(userId), $"調整 {user.Email} 的角色與資料範圍", before, new { user.RoleId, user.DataScope }));
            await repository.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
        return await GetUserAccessAsync(userId, cancellationToken);
    }

    /// <summary>
    /// 新增個人加權或禁止。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="userId">目標帳號。</param>
    /// <param name="request">授權內容。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>新增後的授權內容。</returns>
    public async Task<AccessResult<UserAccessResponse>> AddGrantAsync(Actor actor, long userId, AddGrantRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        ArgumentNullException.ThrowIfNull(request);
        if (request.ExpiresAt is { } expires && expires.ToUniversalTime() <= Now)
        {
            return new(AccessOutcome.Invalid, Message: "到期時間必須晚於現在", ErrorCode: "grant.invalid_expiry");
        }

        var check = await CheckManageUserAsync(actor, userId, cancellationToken);
        if (check.Outcome == AccessOutcome.Succeeded)
        {
            // 禁止也受限制：只能處理自己擁有的權限，避免拿掉別人權限的同時繞過「不能管理比自己大的帳號」
            check = await CheckPermissionsAsync(actor, [request.PermissionCode], [request.PermissionCode], cancellationToken);
        }

        if (check.Outcome != AccessOutcome.Succeeded)
        {
            return check.As<UserAccessResponse>();
        }

        var user = (await repository.FindUserAsync(userId, cancellationToken))!;
        await unitOfWork.ExecuteAsync(async () =>
        {
            var grant = new UserGrantEntity
            {
                UserId = userId,
                PermissionCode = request.PermissionCode,
                Effect = request.Effect,
                Reason = Clean(request.Reason),
                GrantedByUserId = actor.UserId,
                ExpiresAt = request.ExpiresAt?.ToUniversalTime(),
            };
            repository.AddGrant(grant);
            user.AuthVersion++;
            var verb = request.Effect == GrantEffect.Grant ? "加權" : "禁止";
            audit.Record(new AuditEntry(actor, "user_grant.create", "user", Id(userId), $"對 {user.Email} {verb} {request.PermissionCode}",
                After: new { grant.PermissionCode, grant.Effect, grant.Reason, grant.ExpiresAt }));
            await repository.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
        return await GetUserAccessAsync(userId, cancellationToken);
    }

    /// <summary>
    /// 撤銷個人加權或禁止；只填撤銷時間，保留紀錄。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="userId">目標帳號。</param>
    /// <param name="grantId">個人授權。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>撤銷後的授權內容。</returns>
    public async Task<AccessResult<UserAccessResponse>> RevokeGrantAsync(Actor actor, long userId, long grantId, CancellationToken cancellationToken)
    {
        var check = await CheckManageUserAsync(actor, userId, cancellationToken);
        if (check.Outcome != AccessOutcome.Succeeded)
        {
            return check.As<UserAccessResponse>();
        }

        var grant = await repository.FindGrantAsync(userId, grantId, cancellationToken);
        if (grant is null)
        {
            return new(AccessOutcome.NotFound, Message: "找不到這筆授權", ErrorCode: "grant.not_found");
        }

        check = await CheckPermissionsAsync(actor, [grant.PermissionCode], [grant.PermissionCode], cancellationToken);
        if (check.Outcome != AccessOutcome.Succeeded)
        {
            return check.As<UserAccessResponse>();
        }

        if (grant.RevokedAt is null)
        {
            var user = (await repository.FindUserAsync(userId, cancellationToken))!;
            await unitOfWork.ExecuteAsync(async () =>
            {
                grant.RevokedAt = Now;
                user.AuthVersion++;
                audit.Record(new AuditEntry(actor, "user_grant.revoke", "user", Id(userId), $"撤銷 {user.Email} 的 {grant.PermissionCode}",
                    Before: new { grant.PermissionCode, grant.Effect, grant.ExpiresAt }));
                await repository.SaveChangesAsync(cancellationToken);
                return true;
            }, cancellationToken);
        }

        return await GetUserAccessAsync(userId, cancellationToken);
    }

    /// <summary>目前時間（UTC）。</summary>
    private DateTime Now => timeProvider.GetUtcNow().UtcDateTime;

    /// <summary>識別碼轉成稽核紀錄的字串。</summary>
    private static string Id(long id) => id.ToString(CultureInfo.InvariantCulture);

    /// <summary>空白字串存成 null。</summary>
    private static string? Clean(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();

    /// <summary>
    /// 檢查權限清單：每個代號都在權限目錄（不含平台層），且這次變動的代號操作者自己都擁有。
    /// </summary>
    private async Task<AccessResult> CheckPermissionsAsync(Actor actor, IEnumerable<string> permissions, IEnumerable<string> changed, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        var unknown = permissions.FirstOrDefault(code => PermissionCatalog.Find(code) is not { IsPlatform: false });
        if (unknown is not null)
        {
            return new(AccessOutcome.Invalid, $"權限代號不存在：{unknown}", ErrorCode: "permission.unknown");
        }

        var mine = await evaluator.GetAsync(actor.UserId, cancellationToken);
        var missing = changed.FirstOrDefault(code => mine is null || !mine.Permissions.Contains(code));
        return missing is null ? AccessResult.Ok : new(AccessOutcome.Forbidden, $"您沒有 {missing} 權限，不能授予或移除它", ErrorCode: "access.permission_exceeded");
    }

    /// <summary>
    /// 目標帳號不能是自己，且權限與資料範圍不能比操作者大。
    /// </summary>
    private async Task<AccessResult> CheckTargetAsync(Actor actor, UserAccess mine, long userId, CancellationToken cancellationToken)
    {
        if (userId == actor.UserId)
        {
            return new(AccessOutcome.Forbidden, "不能調整自己的帳號授權", ErrorCode: "access.self_change");
        }

        var target = await evaluator.GetAsync(userId, cancellationToken);
        if (target is null)
        {
            return AccessResult.Ok;
        }

        if (target.DataScope > mine.DataScope || target.Permissions.Any(code => !mine.Permissions.Contains(code)))
        {
            return new(AccessOutcome.Forbidden, "這個帳號的權限比您大，不能調整", ErrorCode: "access.target_exceeds");
        }

        return AccessResult.Ok;
    }

    /// <summary>角色實際代表的權限：系統管理員角色為全部租戶權限。</summary>
    private async Task<IReadOnlyCollection<string>> RolePermissionsAsync(RoleEntity role, CancellationToken cancellationToken) =>
        role.SeedKey == SeedRoles.Admin
            ? [.. PermissionCatalog.TenantPermissions.Select(permission => permission.Code)]
            : await repository.RolePermissionCodesAsync(role.Id, cancellationToken);

    /// <summary>轉成角色契約。</summary>
    private static RoleResponse ToResponse(RoleEntity role, IEnumerable<string> permissions, int userCount)
    {
        var locked = role.SeedKey == SeedRoles.Admin;
        var codes = locked ? PermissionCatalog.TenantPermissions.Select(permission => permission.Code) : permissions;
        return new RoleResponse(role.Id, role.Name, role.Description, role.SeedKey, locked, [.. codes.Order(StringComparer.Ordinal)], userCount);
    }
}

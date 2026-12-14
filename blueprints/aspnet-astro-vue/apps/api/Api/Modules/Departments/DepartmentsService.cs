using System.Globalization;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Transactions;
using {{projectName.pascal}}.Api.Modules.Access;
using {{projectName.pascal}}.Api.Modules.Audit;
using {{projectName.pascal}}.Api.Modules.Departments.Data;

namespace {{projectName.pascal}}.Api.Modules.Departments;

/// <summary>
/// 部門樹的管理規則：同一上層內名稱不重複、不能把部門移到自己或自己的下層；
/// 指派帳號的部門受操作者資料範圍限制，也不能調整自己的部門來擴大自己的資料範圍。
/// </summary>
/// <param name="repository">部門資料。</param>
/// <param name="access">帳號管理的授權檢查。</param>
/// <param name="scopes">操作者的資料範圍。</param>
/// <param name="audit">稽核紀錄。</param>
/// <param name="unitOfWork">交易。</param>
public sealed class DepartmentsService(
    IDepartmentRepository repository,
    AccessService access,
    IAccessScopeResolver scopes,
    IAuditTrail audit,
    IUnitOfWork unitOfWork)
{
    /// <summary>
    /// 列出目前租戶的部門。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>部門清單。</returns>
    public async Task<IReadOnlyList<DepartmentResponse>> ListAsync(CancellationToken cancellationToken) =>
        [.. (await repository.ListAsync(cancellationToken)).Select(ToResponse)];

    /// <summary>
    /// 列出目前租戶帳號的所屬部門。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>帳號與部門。</returns>
    public async Task<IReadOnlyList<UserDepartmentResponse>> ListUserDepartmentsAsync(CancellationToken cancellationToken) =>
        [.. (await repository.UserDepartmentsAsync(cancellationToken)).Select(pair => new UserDepartmentResponse(pair.Key, pair.Value))];

    /// <summary>
    /// 新增部門。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="request">部門內容。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>新增結果。</returns>
    public async Task<AccessResult<DepartmentResponse>> CreateAsync(Actor actor, SaveDepartmentRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var check = await CheckAsync(request, null, cancellationToken);
        if (check.Outcome != AccessOutcome.Succeeded)
        {
            return check.As<DepartmentResponse>();
        }

        var department = new DepartmentEntity { ParentId = request.ParentId, Type = request.Type, Name = request.Name.Trim(), IsActive = request.IsActive };
        return await unitOfWork.ExecuteAsync(async () =>
        {
            repository.Add(department);
            await repository.SaveChangesAsync(cancellationToken);
            audit.Record(new AuditEntry(actor, "department.create", "department", Id(department.Id), $"新增部門 {department.Name}", After: ToResponse(department)));
            await repository.SaveChangesAsync(cancellationToken);
            return new AccessResult<DepartmentResponse>(AccessOutcome.Succeeded, ToResponse(department));
        }, cancellationToken);
    }

    /// <summary>
    /// 修改部門。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="departmentId">部門。</param>
    /// <param name="request">新的內容。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>修改結果。</returns>
    public async Task<AccessResult<DepartmentResponse>> UpdateAsync(Actor actor, long departmentId, SaveDepartmentRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var department = await repository.FindAsync(departmentId, cancellationToken);
        if (department is null)
        {
            return new(AccessOutcome.NotFound, Message: "找不到這個部門", ErrorCode: "department.not_found");
        }

        var check = await CheckAsync(request, departmentId, cancellationToken);
        if (check.Outcome != AccessOutcome.Succeeded)
        {
            return check.As<DepartmentResponse>();
        }

        var before = ToResponse(department);
        department.ParentId = request.ParentId;
        department.Type = request.Type;
        department.Name = request.Name.Trim();
        department.IsActive = request.IsActive;
        audit.Record(new AuditEntry(actor, "department.update", "department", Id(departmentId), $"修改部門 {department.Name}", before, ToResponse(department)));
        await repository.SaveChangesAsync(cancellationToken);
        return new(AccessOutcome.Succeeded, ToResponse(department));
    }

    /// <summary>
    /// 調整帳號所屬部門：帳號必須是操作者可以管理的帳號，部門必須在操作者的資料範圍內且啟用中。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="userId">帳號。</param>
    /// <param name="departmentId">部門；null 代表不屬於任何部門。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>調整結果。</returns>
    public async Task<AccessResult> SetUserDepartmentAsync(Actor actor, long userId, long? departmentId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        var check = await access.CheckManageUserAsync(actor, userId, cancellationToken);
        if (check.Outcome != AccessOutcome.Succeeded)
        {
            return check;
        }

        if (departmentId is { } id)
        {
            if (await repository.FindAsync(id, cancellationToken) is not { IsActive: true })
            {
                return new(AccessOutcome.Invalid, "部門不存在或已停用", ErrorCode: "department.unavailable");
            }

            var mine = await scopes.ResolveAsync(actor.UserId, cancellationToken);
            if (mine.Scope != DataScope.Tenant && !mine.DepartmentIds.Contains(id))
            {
                return new(AccessOutcome.Forbidden, "不能指派到您資料範圍以外的部門", ErrorCode: "access.scope_exceeded");
            }
        }

        var user = (await repository.FindUserAsync(userId, cancellationToken))!;
        return await unitOfWork.ExecuteAsync(async () =>
        {
            var before = new { user.DepartmentId };
            user.DepartmentId = departmentId;
            user.AuthVersion++;
            audit.Record(new AuditEntry(actor, "user_department.update", "user", Id(userId), $"調整 {user.Email} 的所屬部門", before, new { user.DepartmentId }));
            await repository.SaveChangesAsync(cancellationToken);
            return AccessResult.Ok;
        }, cancellationToken);
    }

    /// <summary>識別碼轉成稽核紀錄的字串。</summary>
    private static string Id(long id) => id.ToString(CultureInfo.InvariantCulture);

    /// <summary>上層部門存在、不是自己或自己的下層，且同一上層內名稱不重複。</summary>
    private async Task<AccessResult> CheckAsync(SaveDepartmentRequest request, long? selfId, CancellationToken cancellationToken)
    {
        if (request.ParentId is { } parentId)
        {
            if (await repository.FindAsync(parentId, cancellationToken) is null)
            {
                return new(AccessOutcome.Invalid, "上層部門不存在", ErrorCode: "department.parent_not_found");
            }

            if (selfId is { } self && DepartmentDirectory.Subtree(await repository.ListAsync(cancellationToken), self).Contains(parentId))
            {
                return new(AccessOutcome.Invalid, "不能把部門移到自己或自己的下層", ErrorCode: "department.cycle");
            }
        }

        return await repository.NameTakenAsync(request.ParentId, request.Name.Trim(), selfId, cancellationToken)
            ? new(AccessOutcome.Conflict, "同一上層內已有同名部門", ErrorCode: "department.name_taken")
            : AccessResult.Ok;
    }

    /// <summary>轉成部門契約。</summary>
    private static DepartmentResponse ToResponse(DepartmentEntity department) =>
        new(department.Id, department.ParentId, department.Type, department.Name, department.IsActive);
}

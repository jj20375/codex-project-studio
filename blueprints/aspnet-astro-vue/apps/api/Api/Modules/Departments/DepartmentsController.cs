using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Modules.Access;

namespace {{projectName.pascal}}.Api.Modules.Departments;

/// <summary>
/// 部門樹與帳號所屬部門的管理。
/// </summary>
/// <param name="service">部門管理規則。</param>
[ApiController]
[Route("api")]
[Authorize]
public sealed class DepartmentsController(DepartmentsService service) : ControllerBase
{
    /// <summary>
    /// 列出部門。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>部門清單。</returns>
    [HttpGet("departments")]
    [Authorize(Policy = DepartmentPermissionGroup.DepartmentRead)]
    public Task<IReadOnlyList<DepartmentResponse>> List(CancellationToken cancellationToken) => service.ListAsync(cancellationToken);

    /// <summary>
    /// 新增部門。
    /// </summary>
    /// <param name="request">部門內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>新部門。</returns>
    [HttpPost("departments")]
    [Authorize(Policy = DepartmentPermissionGroup.DepartmentCreate)]
    public async Task<ActionResult<DepartmentResponse>> Create(SaveDepartmentRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.CreateAsync(actor, request, cancellationToken);
        return result.Value is { } department ? CreatedAtAction(nameof(List), department) : this.ToProblem(result);
    }

    /// <summary>
    /// 修改部門。
    /// </summary>
    /// <param name="id">部門。</param>
    /// <param name="request">新的內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>修改後的部門。</returns>
    [HttpPut("departments/{id:long}")]
    [Authorize(Policy = DepartmentPermissionGroup.DepartmentUpdate)]
    public async Task<ActionResult<DepartmentResponse>> Update(long id, SaveDepartmentRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.UpdateAsync(actor, id, request, cancellationToken);
        return result.Value is { } department ? department : this.ToProblem(result);
    }

    /// <summary>
    /// 列出帳號的所屬部門。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>帳號與部門。</returns>
    [HttpGet("user-departments")]
    [Authorize(Policy = Permissions.UserRead)]
    public Task<IReadOnlyList<UserDepartmentResponse>> ListUserDepartments(CancellationToken cancellationToken) => service.ListUserDepartmentsAsync(cancellationToken);

    /// <summary>
    /// 調整帳號所屬部門。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="request">部門。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>成功為 204。</returns>
    [HttpPut("users/{userId:long}/department")]
    [Authorize(Policy = Permissions.UserAccessUpdate)]
    public async Task<IActionResult> SetUserDepartment(long userId, SetUserDepartmentRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        ArgumentNullException.ThrowIfNull(request);
        var result = await service.SetUserDepartmentAsync(actor, userId, request.DepartmentId, cancellationToken);
        return result.Outcome == AccessOutcome.Succeeded ? NoContent() : this.ToProblem(result);
    }
}

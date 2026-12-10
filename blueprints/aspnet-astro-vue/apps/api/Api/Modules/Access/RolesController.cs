using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Access;

/// <summary>
/// 角色與權限矩陣的管理。
/// </summary>
/// <param name="service">授權管理規則。</param>
[ApiController]
[Route("api/roles")]
[Authorize]
public sealed class RolesController(AccessService service) : ControllerBase
{
    /// <summary>
    /// 列出目前租戶的角色與權限。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>角色清單。</returns>
    [HttpGet]
    [Authorize(Policy = Permissions.RoleRead)]
    public Task<IReadOnlyList<RoleResponse>> List(CancellationToken cancellationToken) => service.ListRolesAsync(cancellationToken);

    /// <summary>
    /// 新增角色。
    /// </summary>
    /// <param name="request">角色內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>新角色；超出自己的權限為 403、名稱重複為 409。</returns>
    [HttpPost]
    [Authorize(Policy = Permissions.RoleCreate)]
    public async Task<ActionResult<RoleResponse>> Create(SaveRoleRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.CreateRoleAsync(actor, request, cancellationToken);
        return result.Value is { } role ? CreatedAtAction(nameof(List), role) : this.ToProblem(result);
    }

    /// <summary>
    /// 修改角色。
    /// </summary>
    /// <param name="id">角色。</param>
    /// <param name="request">新的角色內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>修改後的角色。</returns>
    [HttpPut("{id:long}")]
    [Authorize(Policy = Permissions.RoleUpdate)]
    public async Task<ActionResult<RoleResponse>> Update(long id, SaveRoleRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.UpdateRoleAsync(actor, id, request, cancellationToken);
        return result.Value is { } role ? role : this.ToProblem(result);
    }

    /// <summary>
    /// 刪除沒有帳號使用的角色。
    /// </summary>
    /// <param name="id">角色。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>成功為 204；仍有帳號使用為 409。</returns>
    [HttpDelete("{id:long}")]
    [Authorize(Policy = Permissions.RoleDelete)]
    public async Task<IActionResult> Delete(long id, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.DeleteRoleAsync(actor, id, cancellationToken);
        return result.Outcome == AccessOutcome.Succeeded ? NoContent() : this.ToProblem(result);
    }
}

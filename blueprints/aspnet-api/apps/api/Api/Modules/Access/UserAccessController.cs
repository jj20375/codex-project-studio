using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Access;

/// <summary>
/// 帳號的角色、資料範圍與個人加權／禁止；查詢時附上合併後的有效權限預覽。
/// </summary>
/// <param name="service">授權管理規則。</param>
[ApiController]
[Route("api/users/{userId:long}")]
[Authorize]
public sealed class UserAccessController(AccessService service) : ControllerBase
{
    /// <summary>
    /// 取得帳號的授權設定與有效權限。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>授權內容。</returns>
    [HttpGet("access")]
    [Authorize(Policy = Permissions.UserRead)]
    public async Task<ActionResult<UserAccessResponse>> Get(long userId, CancellationToken cancellationToken)
    {
        var result = await service.GetUserAccessAsync(userId, cancellationToken);
        return result.Value is { } access ? access : this.ToProblem(result);
    }

    /// <summary>
    /// 調整角色與資料範圍。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="request">新的角色與資料範圍。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>調整後的授權內容。</returns>
    [HttpPut("access")]
    [Authorize(Policy = Permissions.UserAccessUpdate)]
    public async Task<ActionResult<UserAccessResponse>> Update(long userId, UpdateUserAccessRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.UpdateUserAccessAsync(actor, userId, request, cancellationToken);
        return result.Value is { } access ? access : this.ToProblem(result);
    }

    /// <summary>
    /// 新增個人加權或禁止。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="request">授權內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>新增後的授權內容。</returns>
    [HttpPost("grants")]
    [Authorize(Policy = Permissions.UserAccessUpdate)]
    public async Task<ActionResult<UserAccessResponse>> AddGrant(long userId, AddGrantRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.AddGrantAsync(actor, userId, request, cancellationToken);
        return result.Value is { } access ? access : this.ToProblem(result);
    }

    /// <summary>
    /// 撤銷個人加權或禁止。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="grantId">個人授權。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>撤銷後的授權內容。</returns>
    [HttpDelete("grants/{grantId:long}")]
    [Authorize(Policy = Permissions.UserAccessUpdate)]
    public async Task<ActionResult<UserAccessResponse>> RevokeGrant(long userId, long grantId, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.RevokeGrantAsync(actor, userId, grantId, cancellationToken);
        return result.Value is { } access ? access : this.ToProblem(result);
    }
}

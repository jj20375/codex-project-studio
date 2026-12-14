using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Modules.Access;

namespace {{projectName.pascal}}.Api.Modules.Accounts;

/// <summary>
/// 員工帳號管理；查看、新增與修改各自需要 <see cref="Permissions.UserRead"/>、<see cref="Permissions.UserCreate"/>、<see cref="Permissions.UserUpdate"/> 權限。
/// </summary>
/// <param name="service">帳號業務邏輯。</param>
/// <param name="access">授權檢查：新增帳號與停用時不能超出操作者自己的權限。</param>
[ApiController]
[Route("api/users")]
[Authorize]
public sealed class UsersController(AccountsService service, AccessService access) : ControllerBase
{
    /// <summary>
    /// 依列表條件查詢員工帳號。
    /// </summary>
    /// <param name="query">列表條件：keyword 比對電子郵件與顯示名稱；sort 可用 id、email、display_name、created_at。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>這一頁的帳號與總筆數；條件超出範圍為 400。</returns>
    [HttpGet]
    [Authorize(Policy = Permissions.UserRead)]
    public Task<PagedResult<UserResponse>> List([FromQuery] ListQuery query, CancellationToken cancellationToken) => service.ListUsersAsync(query, cancellationToken);

    /// <summary>
    /// 新增員工帳號。
    /// </summary>
    /// <param name="request">帳號內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>新帳號；電子郵件重複為 409，角色或密碼不符為 400。</returns>
    [HttpPost]
    [Authorize(Policy = Permissions.UserCreate)]
    public async Task<ActionResult<UserResponse>> Create(CreateUserRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        // 不能指派自己沒有的權限或比自己大的資料範圍
        var check = await access.CheckAssignmentAsync(actor, request.RoleId, request.DataScope, cancellationToken);
        if (check.Outcome != AccessOutcome.Succeeded)
        {
            return this.ToProblem(check);
        }

        var result = await service.CreateUserAsync(request, actor, cancellationToken);
        return result.Outcome switch
        {
            CreateUserOutcome.Created when result.User is { } user => CreatedAtAction(nameof(List), user),
            CreateUserOutcome.EmailTaken => this.Fail(StatusCodes.Status409Conflict, "user.email_taken", "這個電子郵件已經有帳號"),
            CreateUserOutcome.UnknownRole => this.Fail(StatusCodes.Status400BadRequest, "role.not_found", "角色不存在"),
            _ => this.Fail(StatusCodes.Status400BadRequest, "user.password_invalid", "密碼須為 12 到 128 字"),
        };
    }

    /// <summary>
    /// 啟用或停用帳號；停用後該帳號的登入立即失效。
    /// </summary>
    /// <param name="id">帳號識別碼。</param>
    /// <param name="request">啟用狀態。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>204；帳號不存在為 404，停用自己為 400。</returns>
    [HttpPut("{id:long}/active")]
    [Authorize(Policy = Permissions.UserUpdate)]
    public async Task<IActionResult> SetActive(long id, SetUserActiveRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        // 停用自己另有明確的錯誤訊息；其餘情況不能管理權限比自己大的帳號
        if (id != actor.UserId && await access.CheckManageUserAsync(actor, id, cancellationToken) is { Outcome: not AccessOutcome.Succeeded } check)
        {
            return this.ToProblem(check);
        }

        return await service.SetActiveAsync(id, request.IsActive, actor, cancellationToken) switch
        {
            SetUserActiveOutcome.Updated => NoContent(),
            SetUserActiveOutcome.NotFound => this.Fail(StatusCodes.Status404NotFound, "user.not_found", "找不到這個帳號"),
            _ => this.Fail(StatusCodes.Status400BadRequest, "user.self_deactivate", "不能停用自己的帳號"),
        };
    }
}

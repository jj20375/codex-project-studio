using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Accounts;

/// <summary>
/// 員工帳號管理；查看、新增與修改各自需要 <see cref="Permissions.UserRead"/>、<see cref="Permissions.UserCreate"/>、<see cref="Permissions.UserUpdate"/> 權限。
/// </summary>
/// <param name="service">帳號業務邏輯。</param>
[ApiController]
[Route("api/users")]
[Authorize]
public sealed class UsersController(AccountsService service) : ControllerBase
{
    /// <summary>
    /// 列出全部員工帳號。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>帳號清單。</returns>
    [HttpGet]
    [Authorize(Policy = Permissions.UserRead)]
    public Task<IReadOnlyList<UserResponse>> List(CancellationToken cancellationToken) => service.ListUsersAsync(cancellationToken);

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
        var result = await service.CreateUserAsync(request, cancellationToken);
        return result.Outcome switch
        {
            CreateUserOutcome.Created when result.User is { } user => CreatedAtAction(nameof(List), user),
            CreateUserOutcome.EmailTaken => Problem(statusCode: StatusCodes.Status409Conflict, title: "這個電子郵件已經有帳號"),
            CreateUserOutcome.UnknownRole => Problem(statusCode: StatusCodes.Status400BadRequest, title: "角色不存在"),
            _ => Problem(statusCode: StatusCodes.Status400BadRequest, title: "密碼須為 12 到 128 字"),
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
        var actorId = AuthClaims.UserId(User);
        if (actorId is null)
        {
            return Unauthorized();
        }

        return await service.SetActiveAsync(id, request.IsActive, actorId.Value, cancellationToken) switch
        {
            SetUserActiveOutcome.Updated => NoContent(),
            SetUserActiveOutcome.NotFound => Problem(statusCode: StatusCodes.Status404NotFound, title: "找不到這個帳號"),
            _ => Problem(statusCode: StatusCodes.Status400BadRequest, title: "不能停用自己的帳號"),
        };
    }
}

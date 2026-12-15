using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Modules.Access;

namespace {{projectName.pascal}}.Api.Modules.Notifications;

/// <summary>
/// 站內通知：每位登入者只看得到寫給自己、而且目前仍有權限看的通知；發送公告需要 notification.create。
/// </summary>
/// <param name="service">通知規則。</param>
[ApiController]
[Route("api/notifications")]
[Authorize]
public sealed class NotificationsController(NotificationsService service) : ControllerBase
{
    /// <summary>
    /// 列出自己的通知。
    /// </summary>
    /// <param name="query">只列未讀與分頁。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>這一頁的通知與未讀數。</returns>
    [HttpGet]
    public async Task<ActionResult<NotificationListResponse>> List([FromQuery] NotificationListQuery query, CancellationToken cancellationToken) =>
        AuthClaims.ActorOf(User) is { } actor ? await service.ListAsync(actor, query, cancellationToken) : Unauthorized();

    /// <summary>
    /// 自己的未讀數（通知鈴鐺定期查詢或收到推送後查詢）。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>未讀數。</returns>
    [HttpGet("unread-count")]
    public async Task<ActionResult<UnreadCountResponse>> UnreadCount(CancellationToken cancellationToken) =>
        AuthClaims.ActorOf(User) is { } actor ? await service.UnreadCountAsync(actor, cancellationToken) : Unauthorized();

    /// <summary>
    /// 把一則通知標成已讀。
    /// </summary>
    /// <param name="id">通知識別碼。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>成功為 204。</returns>
    [HttpPost("{id:long}/read")]
    public async Task<IActionResult> MarkRead(long id, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.MarkReadAsync(actor, id, cancellationToken);
        return result.Outcome == AccessOutcome.Succeeded ? NoContent() : this.ToProblem(result);
    }

    /// <summary>
    /// 全部標成已讀。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>成功為 204。</returns>
    [HttpPost("read-all")]
    public async Task<IActionResult> MarkAllRead(CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        await service.MarkAllReadAsync(actor, cancellationToken);
        return NoContent();
    }

    /// <summary>
    /// 發送公告給指定帳號。
    /// </summary>
    /// <param name="request">內容與收件人。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>實際收到的人數。</returns>
    [HttpPost("send")]
    [Authorize(Policy = NotificationPermissionGroup.NotificationCreate)]
    public async Task<ActionResult<SendNotificationResponse>> Send(SendNotificationRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.SendAnnouncementAsync(actor, request, cancellationToken);
        return result.Value is { } sent ? sent : this.ToProblem(result);
    }
}

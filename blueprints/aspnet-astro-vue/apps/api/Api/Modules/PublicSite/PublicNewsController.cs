using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Http;

namespace {{projectName.pascal}}.Api.Modules.PublicSite;

/// <summary>
/// 公開網站的最新消息：不需登入，只能讀取已發布的消息。公開端點一律放在 /api/public/ 底下並明確標示 [AllowAnonymous]，
/// 其他端點維持預設的「必須登入」；AnonymousEndpointTests 會檢查沒有其他端點被意外公開。
/// </summary>
/// <param name="service">消息規則。</param>
[ApiController]
[Route("api/public/news")]
[AllowAnonymous]
public sealed class PublicNewsController(NewsPostsService service) : ControllerBase
{
    /// <summary>
    /// 已發布的消息列表（不含內文）。
    /// </summary>
    /// <param name="query">分頁。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>這一頁的消息。</returns>
    [HttpGet]
    public Task<PagedResult<PublicNewsResponse>> List([FromQuery] PublicNewsQuery query, CancellationToken cancellationToken) => service.ListPublishedAsync(query, cancellationToken);

    /// <summary>
    /// 單則已發布的消息。
    /// </summary>
    /// <param name="id">公開識別碼。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>消息；未發布或不存在回 404。</returns>
    [HttpGet("{id:guid}")]
    public async Task<ActionResult<PublicNewsResponse>> Get(Guid id, CancellationToken cancellationToken) =>
        await service.FindPublishedAsync(id, cancellationToken) is { } post ? post : this.Fail(StatusCodes.Status404NotFound, "news_post.not_found", "找不到這則消息");
}

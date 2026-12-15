using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Modules.Access;

namespace {{projectName.pascal}}.Api.Modules.PublicSite;

/// <summary>
/// 後台管理最新消息；每個動作都需要對應的 news_post 權限。
/// </summary>
/// <param name="service">消息規則。</param>
[ApiController]
[Route("api/news-posts")]
[Authorize]
public sealed class NewsPostsController(NewsPostsService service) : ControllerBase
{
    /// <summary>
    /// 列出消息（含未發布）。
    /// </summary>
    /// <param name="query">搜尋（標題）、排序（created_at、published_at、title）與分頁。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>這一頁的消息。</returns>
    [HttpGet]
    [Authorize(Policy = NewsPermissionGroup.NewsPostRead)]
    public Task<PagedResult<NewsPostResponse>> List([FromQuery] ListQuery query, CancellationToken cancellationToken) => service.ListAsync(query, cancellationToken);

    /// <summary>
    /// 新增消息。
    /// </summary>
    /// <param name="request">內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>新消息。</returns>
    [HttpPost]
    [Authorize(Policy = NewsPermissionGroup.NewsPostCreate)]
    public async Task<ActionResult<NewsPostResponse>> Create(SaveNewsPostRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var post = await service.CreateAsync(actor, request, cancellationToken);
        return CreatedAtAction(nameof(List), post);
    }

    /// <summary>
    /// 修改消息。
    /// </summary>
    /// <param name="id">識別碼。</param>
    /// <param name="request">新的內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>修改後的消息。</returns>
    [HttpPut("{id:long}")]
    [Authorize(Policy = NewsPermissionGroup.NewsPostUpdate)]
    public async Task<ActionResult<NewsPostResponse>> Update(long id, SaveNewsPostRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.UpdateAsync(actor, id, request, cancellationToken);
        return result.Value is { } post ? post : this.ToProblem(result);
    }

    /// <summary>
    /// 刪除消息。
    /// </summary>
    /// <param name="id">識別碼。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>成功為 204。</returns>
    [HttpDelete("{id:long}")]
    [Authorize(Policy = NewsPermissionGroup.NewsPostDelete)]
    public async Task<IActionResult> Delete(long id, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.DeleteAsync(actor, id, cancellationToken);
        return result.Outcome == AccessOutcome.Succeeded ? NoContent() : this.ToProblem(result);
    }
}

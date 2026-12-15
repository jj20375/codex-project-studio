using {{projectName.pascal}}.Api.Infrastructure.Auth;
using Microsoft.Extensions.Options;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;
using {{projectName.pascal}}.Api.Modules.Access;
using {{projectName.pascal}}.Api.Modules.Audit;
using {{projectName.pascal}}.Api.Modules.PublicSite.Data;

namespace {{projectName.pascal}}.Api.Modules.PublicSite;

/// <summary>
/// 最新消息的規則：後台維護（含未發布與排程），公開端點只回傳已發布且發布時間已到的消息與可公開的欄位。
/// </summary>
/// <param name="repository">消息資料。</param>
/// <param name="audit">稽核紀錄。</param>
/// <param name="clock">時間來源。</param>
/// <param name="tenants">目前租戶；公開端點沒有登入者，改用設定指定的租戶。</param>
/// <param name="settings">公開網站設定。</param>
public sealed class NewsPostsService(INewsPostRepository repository, IAuditTrail audit, TimeProvider clock, ICurrentTenant tenants, IOptions<PublicSiteSettings> settings)
{
    /// <summary>找不到時的結果。</summary>
    private static readonly AccessResult _notFound = new(AccessOutcome.NotFound, "找不到這則消息", ErrorCode: "news_post.not_found");

    /// <summary>
    /// 後台列表。
    /// </summary>
    /// <param name="query">搜尋、排序與分頁。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這一頁的消息。</returns>
    public async Task<PagedResult<NewsPostResponse>> ListAsync(ListQuery query, CancellationToken cancellationToken) =>
        (await repository.ListAsync(query, cancellationToken)).Map(ToResponse);

    /// <summary>
    /// 新增消息。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="request">內容。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>新消息。</returns>
    public async Task<NewsPostResponse> CreateAsync(Actor actor, SaveNewsPostRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var post = new NewsPostEntity { PublicId = Guid.NewGuid(), Title = string.Empty, Body = string.Empty };
        Apply(post, request);
        repository.Add(post);
        audit.Record(new AuditEntry(actor, "news_post.create", "news_post", post.PublicId.ToString(), $"新增消息「{post.Title}」"));
        await repository.SaveChangesAsync(cancellationToken);
        return ToResponse(post);
    }

    /// <summary>
    /// 修改消息。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="id">識別碼。</param>
    /// <param name="request">新的內容。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>修改後的消息。</returns>
    public async Task<AccessResult<NewsPostResponse>> UpdateAsync(Actor actor, long id, SaveNewsPostRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var post = await repository.FindAsync(id, cancellationToken);
        if (post is null)
        {
            return _notFound.As<NewsPostResponse>();
        }

        var before = ToResponse(post);
        Apply(post, request);
        audit.Record(new AuditEntry(actor, "news_post.update", "news_post", post.PublicId.ToString(), $"修改消息「{post.Title}」", Before: before));
        await repository.SaveChangesAsync(cancellationToken);
        return new(AccessOutcome.Succeeded, ToResponse(post));
    }

    /// <summary>
    /// 刪除消息（軟刪除）。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="id">識別碼。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>刪除結果。</returns>
    public async Task<AccessResult> DeleteAsync(Actor actor, long id, CancellationToken cancellationToken)
    {
        var post = await repository.FindAsync(id, cancellationToken);
        if (post is null)
        {
            return _notFound;
        }

        repository.Remove(post);
        audit.Record(new AuditEntry(actor, "news_post.delete", "news_post", post.PublicId.ToString(), $"刪除消息「{post.Title}」", Before: ToResponse(post)));
        await repository.SaveChangesAsync(cancellationToken);
        return AccessResult.Ok;
    }

    /// <summary>
    /// 公開列表（不含內文）。
    /// </summary>
    /// <param name="query">分頁。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這一頁的已發布消息。</returns>
    public async Task<PagedResult<PublicNewsResponse>> ListPublishedAsync(PublicNewsQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        using var tenant = tenants.Use(settings.Value.TenantId);
        var page = await repository.ListPublishedAsync(clock.GetUtcNow().UtcDateTime, query.Page, query.PageSize, cancellationToken);
        return page.Map(post => new PublicNewsResponse(post.PublicId, post.Title, post.Summary, null, post.PublishedAt!.Value));
    }

    /// <summary>
    /// 公開的單則消息。
    /// </summary>
    /// <param name="publicId">公開識別碼。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>消息；未發布或不存在為 null。</returns>
    public async Task<PublicNewsResponse?> FindPublishedAsync(Guid publicId, CancellationToken cancellationToken)
    {
        using var tenant = tenants.Use(settings.Value.TenantId);
        return await repository.FindPublishedAsync(publicId, clock.GetUtcNow().UtcDateTime, cancellationToken) is { } post
            ? new PublicNewsResponse(post.PublicId, post.Title, post.Summary, post.Body, post.PublishedAt!.Value)
            : null;
    }

    /// <summary>把請求內容寫進消息；發布但沒填時間時以現在為準，取消發布時清除發布時間。</summary>
    private void Apply(NewsPostEntity post, SaveNewsPostRequest request)
    {
        post.Title = request.Title.Trim();
        post.Summary = string.IsNullOrWhiteSpace(request.Summary) ? null : request.Summary.Trim();
        post.Body = request.Body.Trim();
        post.IsPublished = request.IsPublished;
        post.PublishedAt = request.IsPublished ? (request.PublishedAt?.ToUniversalTime() ?? post.PublishedAt ?? clock.GetUtcNow().UtcDateTime) : null;
    }

    /// <summary>轉成後台契約。</summary>
    private static NewsPostResponse ToResponse(NewsPostEntity post) =>
        new(post.Id, post.PublicId, post.Title, post.Summary, post.Body, post.IsPublished, post.PublishedAt, post.UpdatedAt);
}

using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.PublicSite.Data;

/// <summary>
/// 以 EF Core 存取最新消息。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class NewsPostRepository(AppDbContext db) : INewsPostRepository
{
    /// <summary>後台列表可排序的欄位。</summary>
    private static readonly SortColumns<NewsPostEntity> _sortColumns = new SortColumns<NewsPostEntity>("created_at", defaultDesc: true)
        .Add("created_at", post => post.CreatedAt)
        .Add("published_at", post => post.PublishedAt)
        .Add("title", post => post.Title);

    /// <inheritdoc />
    public Task<PagedResult<NewsPostEntity>> ListAsync(ListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var rows = db.Set<NewsPostEntity>().AsNoTracking();
        if (query.Term is { } term)
        {
            rows = rows.Where(post => post.Title.ToLower().Contains(term));
        }

        return _sortColumns.Apply(rows, query).ToPageAsync(query, cancellationToken);
    }

    /// <inheritdoc />
    public Task<PagedResult<NewsPostEntity>> ListPublishedAsync(DateTime now, int page, int pageSize, CancellationToken cancellationToken) =>
        Published(now).OrderByDescending(post => post.PublishedAt).ThenByDescending(post => post.Id)
            .ToPageAsync(new ListQuery { Page = page, PageSize = pageSize }, cancellationToken);

    /// <inheritdoc />
    public Task<NewsPostEntity?> FindAsync(long id, CancellationToken cancellationToken) =>
        db.Set<NewsPostEntity>().SingleOrDefaultAsync(post => post.Id == id, cancellationToken);

    /// <inheritdoc />
    public Task<NewsPostEntity?> FindPublishedAsync(Guid publicId, DateTime now, CancellationToken cancellationToken) =>
        Published(now).SingleOrDefaultAsync(post => post.PublicId == publicId, cancellationToken);

    /// <inheritdoc />
    public void Add(NewsPostEntity post) => db.Set<NewsPostEntity>().Add(post);

    /// <inheritdoc />
    public void Remove(NewsPostEntity post) => db.Set<NewsPostEntity>().Remove(post);

    /// <inheritdoc />
    public Task SaveChangesAsync(CancellationToken cancellationToken) => db.SaveChangesAsync(cancellationToken);

    /// <summary>已發布且發布時間已到的消息。</summary>
    private IQueryable<NewsPostEntity> Published(DateTime now) =>
        db.Set<NewsPostEntity>().AsNoTracking().Where(post => post.IsPublished && post.PublishedAt != null && post.PublishedAt <= now);
}

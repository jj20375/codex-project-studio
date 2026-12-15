using {{projectName.pascal}}.Api.Infrastructure.Http;

namespace {{projectName.pascal}}.Api.Modules.PublicSite.Data;

/// <summary>
/// 最新消息的資料存取；軟刪除與租戶由查詢過濾器處理。
/// </summary>
public interface INewsPostRepository
{
    /// <summary>
    /// 後台列表：搜尋標題、排序（published_at、created_at、title）與分頁。
    /// </summary>
    /// <param name="query">搜尋、排序與分頁。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這一頁的消息。</returns>
    Task<PagedResult<NewsPostEntity>> ListAsync(ListQuery query, CancellationToken cancellationToken);

    /// <summary>
    /// 公開列表：已發布且發布時間已到的消息，新的在前。
    /// </summary>
    /// <param name="now">目前時間（UTC）。</param>
    /// <param name="page">頁碼。</param>
    /// <param name="pageSize">每頁筆數。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這一頁的消息。</returns>
    Task<PagedResult<NewsPostEntity>> ListPublishedAsync(DateTime now, int page, int pageSize, CancellationToken cancellationToken);

    /// <summary>
    /// 依識別碼取得（後台編輯用，會追蹤變更）。
    /// </summary>
    /// <param name="id">識別碼。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>消息；不存在為 null。</returns>
    Task<NewsPostEntity?> FindAsync(long id, CancellationToken cancellationToken);

    /// <summary>
    /// 依公開識別碼取得已發布的消息。
    /// </summary>
    /// <param name="publicId">公開識別碼。</param>
    /// <param name="now">目前時間（UTC）。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>消息；不存在或尚未發布為 null。</returns>
    Task<NewsPostEntity?> FindPublishedAsync(Guid publicId, DateTime now, CancellationToken cancellationToken);

    /// <summary>
    /// 新增消息（存檔前）。
    /// </summary>
    /// <param name="post">消息。</param>
    void Add(NewsPostEntity post);

    /// <summary>
    /// 刪除消息（軟刪除，存檔前）。
    /// </summary>
    /// <param name="post">消息。</param>
    void Remove(NewsPostEntity post);

    /// <summary>
    /// 儲存變更。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task SaveChangesAsync(CancellationToken cancellationToken);
}

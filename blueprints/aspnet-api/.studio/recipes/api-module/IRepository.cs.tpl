using {{projectName.pascal}}.Api.Infrastructure.Http;

namespace {{projectName.pascal}}.Api.Modules.{{name.pascal}}.Data;

/// <summary>
/// {{name.pascal}} 的資料來源；以介面隔離，讓 Service 可以用假資料測試。
/// </summary>
public interface I{{name.pascal}}Repository
{
    /// <summary>
    /// 依列表條件查詢；關鍵字比對名稱，可排序 id、name、created_at，預設依 id。
    /// </summary>
    /// <param name="query">列表條件。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>這一頁的資料與總筆數。</returns>
    Task<PagedResult<{{name.pascal}}Entity>> ListAsync(ListQuery query, CancellationToken cancellationToken);

    /// <summary>
    /// 以識別碼找一筆資料。
    /// </summary>
    /// <param name="id">識別碼。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>資料（不追蹤）；找不到或不屬於目前租戶時為 null。</returns>
    Task<{{name.pascal}}Entity?> FindAsync(long id, CancellationToken cancellationToken);

    /// <summary>
    /// 新增一筆資料並儲存。
    /// </summary>
    /// <param name="entity">要新增的資料。</param>
    /// <param name="cancellationToken">要求取消時停止寫入。</param>
    /// <returns>寫入完成的工作。</returns>
    Task AddAsync({{name.pascal}}Entity entity, CancellationToken cancellationToken);
}

using {{projectName.pascal}}.Api.Infrastructure.Http;

namespace {{projectName.pascal}}.Api.Modules.Files.Data;

/// <summary>
/// 檔案與附件關聯的資料來源。一般查詢只看目前租戶且排除已刪除的檔案；檔案服務回呼與清理工作沒有登入者，另用跨租戶的查詢。
/// </summary>
public interface IFileRepository
{
    /// <summary>
    /// 新增檔案與它的附件關聯（尚未儲存檔案的識別碼由儲存後回填）。
    /// </summary>
    /// <param name="file">檔案。</param>
    /// <param name="attachment">附件關聯，FileId 於儲存檔案後設定。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task AddAsync(FileEntity file, FileAttachmentEntity attachment, CancellationToken cancellationToken);

    /// <summary>
    /// 依對外識別碼找目前租戶、未刪除的檔案與附件關聯（追蹤）。
    /// </summary>
    /// <param name="publicId">對外識別碼。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>檔案與附件；不存在時為 null。</returns>
    Task<FileRow?> FindAsync(Guid publicId, CancellationToken cancellationToken);

    /// <summary>
    /// 列出某筆業務資料已完成的附件。
    /// </summary>
    /// <param name="ownerType">業務資料類型。</param>
    /// <param name="ownerId">業務資料識別碼。</param>
    /// <param name="createdBy">只看這個帳號上傳的檔案；null 代表全部。</param>
    /// <param name="query">搜尋、排序與分頁。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這一頁的附件。</returns>
    Task<PagedResult<FileRow>> ListAsync(string ownerType, long ownerId, long? createdBy, ListQuery query, CancellationToken cancellationToken);

    /// <summary>
    /// 檔案服務回呼時找檔案（追蹤、跨租戶、含已刪除），呼叫端自己判斷狀態。
    /// </summary>
    /// <param name="publicId">對外識別碼。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>檔案；不存在時為 null。</returns>
    Task<FileEntity?> FindForCallbackAsync(Guid publicId, CancellationToken cancellationToken);

    /// <summary>
    /// 逾時仍未完成的上傳（跨租戶、追蹤），清理工作把它們標成刪除。
    /// </summary>
    /// <param name="createdBefore">建立時間早於這個時間的才算逾時。</param>
    /// <param name="take">一次最多幾筆。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>檔案。</returns>
    Task<IReadOnlyList<FileEntity>> ListStaleUploadsAsync(DateTime createdBefore, int take, CancellationToken cancellationToken);

    /// <summary>
    /// 可以清除物件的檔案（跨租戶、追蹤）：已刪除且尚未清除，從未完成的立即清除，完成過的要超過保留期。
    /// </summary>
    /// <param name="deletedBefore">完成過的檔案，刪除時間早於這個時間才清除。</param>
    /// <param name="take">一次最多幾筆。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>檔案。</returns>
    Task<IReadOnlyList<FileEntity>> ListPurgeableAsync(DateTime deletedBefore, int take, CancellationToken cancellationToken);

    /// <summary>
    /// 標記刪除（由資料層改成填 deleted_at 的軟刪除）。
    /// </summary>
    /// <param name="file">檔案。</param>
    void Remove(FileEntity file);

    /// <summary>
    /// 儲存變更。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task SaveChangesAsync(CancellationToken cancellationToken);
}

/// <summary>
/// 檔案與它的附件關聯；用屬性初始化而非建構式，EF Core 才能在投影後繼續轉譯排序與篩選。
/// </summary>
public sealed record FileRow
{
    /// <summary>檔案。</summary>
    public required FileEntity File { get; init; }

    /// <summary>附件關聯。</summary>
    public required FileAttachmentEntity Attachment { get; init; }
}

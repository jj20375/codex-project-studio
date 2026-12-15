using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.Files.Data;

/// <summary>
/// 以 EF Core 存取檔案；租戶與軟刪除由資料庫內容的查詢過濾器處理，跨租戶查詢明確以 IgnoreQueryFilters 標示。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class FileRepository(AppDbContext db) : IFileRepository
{
    /// <summary>列表可排序的欄位；代號即前端送來的 sort。</summary>
    private static readonly SortColumns<FileRow> _sortColumns = new SortColumns<FileRow>("created_at", defaultDesc: true)
        .Add("created_at", row => row.File.CreatedAt)
        .Add("original_name", row => row.File.OriginalName)
        .Add("size_bytes", row => row.File.SizeBytes);

    /// <inheritdoc />
    public async Task AddAsync(FileEntity file, FileAttachmentEntity attachment, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(attachment);
        db.Set<FileEntity>().Add(file);
        await db.SaveChangesAsync(cancellationToken);
        attachment.FileId = file.Id;
        db.Set<FileAttachmentEntity>().Add(attachment);
    }

    /// <inheritdoc />
    public Task<FileRow?> FindAsync(Guid publicId, CancellationToken cancellationToken) =>
        Rows().SingleOrDefaultAsync(row => row.File.PublicId == publicId, cancellationToken);

    /// <inheritdoc />
    public Task<PagedResult<FileRow>> ListAsync(string ownerType, long ownerId, long? createdBy, ListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var rows = Rows().AsNoTracking().Where(row => row.Attachment.OwnerType == ownerType && row.Attachment.OwnerId == ownerId && row.File.Status == FileStatus.Ready);
        if (createdBy is { } userId)
        {
            rows = rows.Where(row => row.File.CreatedBy == userId);
        }

        if (query.Term is { } term)
        {
            rows = rows.Where(row => row.File.OriginalName.ToLower().Contains(term));
        }

        return _sortColumns.Apply(rows, query).ToPageAsync(query, cancellationToken);
    }

    /// <inheritdoc />
    public Task<FileEntity?> FindForCallbackAsync(Guid publicId, CancellationToken cancellationToken) =>
        db.Set<FileEntity>().IgnoreQueryFilters().SingleOrDefaultAsync(file => file.PublicId == publicId, cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyList<FileEntity>> ListStaleUploadsAsync(DateTime createdBefore, int take, CancellationToken cancellationToken) =>
        await db.Set<FileEntity>().IgnoreQueryFilters()
            .Where(file => file.Status == FileStatus.Uploading && file.DeletedAt == null && file.CreatedAt < createdBefore)
            .OrderBy(file => file.Id).Take(take).ToListAsync(cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyList<FileEntity>> ListPurgeableAsync(DateTime deletedBefore, int take, CancellationToken cancellationToken) =>
        await db.Set<FileEntity>().IgnoreQueryFilters()
            .Where(file => file.DeletedAt != null && file.PurgedAt == null && (file.CompletedAt == null || file.DeletedAt < deletedBefore))
            .OrderBy(file => file.Id).Take(take).ToListAsync(cancellationToken);

    /// <inheritdoc />
    public void Remove(FileEntity file)
    {
        // 刪除會由稽核攔截器改成軟刪除，附件關聯保留；先停止追蹤一起查出的關聯，EF Core 才不會在標記刪除時要求切斷必要關聯
        foreach (var attachment in db.ChangeTracker.Entries<FileAttachmentEntity>().Where(entry => entry.Entity.FileId == file.Id).ToList())
        {
            attachment.State = EntityState.Detached;
        }

        db.Set<FileEntity>().Remove(file);
    }

    /// <inheritdoc />
    public Task SaveChangesAsync(CancellationToken cancellationToken) => db.SaveChangesAsync(cancellationToken);

    /// <summary>檔案與附件關聯的聯結查詢（套用租戶與軟刪除過濾）。</summary>
    private IQueryable<FileRow> Rows() =>
        from file in db.Set<FileEntity>()
        join attachment in db.Set<FileAttachmentEntity>() on file.Id equals attachment.FileId
        select new FileRow { File = file, Attachment = attachment };
}

using System.Globalization;
using Microsoft.Extensions.Options;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Infrastructure.Transactions;
using {{projectName.pascal}}.Api.Modules.Access;
using {{projectName.pascal}}.Api.Modules.Audit;
using {{projectName.pascal}}.Api.Modules.Files.Data;

namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>
/// 附件的業務規則：上傳前檢查所屬資料的權限、副檔名與大小並建立 uploading 紀錄，檔案服務回呼核對大小後才變成 ready；
/// 列表、下載與刪除每次都重新檢查所屬資料的權限，下載 token 只在檢查通過後簽發。
/// </summary>
/// <param name="repository">檔案資料。</param>
/// <param name="owners">各業務資料類型的附件授權。</param>
/// <param name="tokens">token 簽發。</param>
/// <param name="settings">檔案服務設定。</param>
/// <param name="audit">稽核紀錄。</param>
/// <param name="unitOfWork">交易。</param>
/// <param name="clock">時間來源。</param>
public sealed class FilesService(
    IFileRepository repository,
    IEnumerable<IFileOwnerPolicy> owners,
    FileTokenService tokens,
    IOptions<MediaSettings> settings,
    IAuditTrail audit,
    IUnitOfWork unitOfWork,
    TimeProvider clock)
{
    /// <summary>檔案服務未設定時的結果。</summary>
    private static readonly AccessResult _notConfigured = new(AccessOutcome.Invalid, "檔案服務尚未設定，請聯絡系統管理員", ErrorCode: "file.service_unavailable");

    /// <summary>
    /// 開始上傳：建立 uploading 紀錄並簽發上傳 token。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="request">檔名、大小與所屬資料。</param>
    /// <param name="mode">上傳方式；分段上傳由分段上傳能力的端點指定。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>上傳授權。</returns>
    public async Task<AccessResult<UploadTicketResponse>> BeginUploadAsync(Actor actor, BeginUploadRequest request, FileUploadMode mode, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!settings.Value.IsConfigured)
        {
            return _notConfigured.As<UploadTicketResponse>();
        }

        var access = await CheckOwnerAsync(actor, request.OwnerType, request.OwnerId, cancellationToken);
        if (!access.CanWrite)
        {
            return new(AccessOutcome.Forbidden, Message: "您不能在這筆資料上傳附件", ErrorCode: "file.owner_forbidden");
        }

        var name = Path.GetFileName(request.FileName.Trim());
        var extension = FileTypes.ExtensionOf(name);
        if (!FileTypes.All.TryGetValue(extension, out var contentType))
        {
            return new(AccessOutcome.Invalid, Message: "不支援這種檔案類型", ErrorCode: "file.type_not_allowed");
        }

        var limit = (mode == FileUploadMode.Chunked ? settings.Value.MaxChunkedUploadMegabytes : settings.Value.MaxUploadMegabytes) * 1024L * 1024L;
        if (request.SizeBytes > limit)
        {
            return new(AccessOutcome.Invalid, Message: $"檔案不能超過 {limit / 1024 / 1024} MB", ErrorCode: "file.too_large");
        }

        var publicId = Guid.NewGuid();
        var now = clock.GetUtcNow().UtcDateTime;
        var file = new FileEntity
        {
            PublicId = publicId,
            OriginalName = name,
            Extension = extension,
            ContentType = contentType,
            SizeBytes = request.SizeBytes,
            StorageKey = string.Create(CultureInfo.InvariantCulture, $"{now:yyyy}/{now:MM}/{publicId}"),
            UploadMode = mode,
            Status = FileStatus.Uploading,
        };
        var attachment = new FileAttachmentEntity { OwnerType = request.OwnerType, OwnerId = request.OwnerId, Category = request.Category };
        await unitOfWork.ExecuteAsync(async () =>
        {
            await repository.AddAsync(file, attachment, cancellationToken);
            await repository.SaveChangesAsync(cancellationToken);
            return true;
        }, cancellationToken);
        return new(AccessOutcome.Succeeded, Ticket(file));
    }

    /// <summary>
    /// 換發上傳 token（上傳中途 token 過期時續傳用）；只有上傳者本人、檔案仍在上傳中且仍有上傳權限時可以換發。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="fileId">檔案對外識別碼。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>新的上傳授權。</returns>
    public async Task<AccessResult<UploadTicketResponse>> RenewUploadAsync(Actor actor, Guid fileId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        if (!settings.Value.IsConfigured)
        {
            return _notConfigured.As<UploadTicketResponse>();
        }

        var row = await repository.FindAsync(fileId, cancellationToken);
        if (row is null || row.File.CreatedBy != actor.UserId)
        {
            return new(AccessOutcome.NotFound, Message: "找不到這個上傳", ErrorCode: "file.not_found");
        }

        if (row.File.Status != FileStatus.Uploading)
        {
            return new(AccessOutcome.Conflict, Message: "這個檔案已經上傳完成", ErrorCode: "file.already_completed");
        }

        var access = await CheckOwnerAsync(actor, row.Attachment.OwnerType, row.Attachment.OwnerId, cancellationToken);
        return access.CanWrite
            ? new(AccessOutcome.Succeeded, Ticket(row.File))
            : new(AccessOutcome.Forbidden, Message: "您不能在這筆資料上傳附件", ErrorCode: "file.owner_forbidden");
    }

    /// <summary>
    /// 列出某筆業務資料已完成的附件。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="owner">業務資料。</param>
    /// <param name="query">搜尋、排序與分頁。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這一頁的附件。</returns>
    public async Task<AccessResult<PagedResult<FileResponse>>> ListAsync(Actor actor, FileOwnerQuery owner, ListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(owner);
        var access = await CheckOwnerAsync(actor, owner.OwnerType, owner.OwnerId, cancellationToken);
        if (!access.CanRead)
        {
            return new(AccessOutcome.Forbidden, Message: "您不能查看這筆資料的附件", ErrorCode: "file.owner_forbidden");
        }

        var page = await repository.ListAsync(owner.OwnerType, owner.OwnerId, access.OnlyOwnFiles ? actor.UserId : null, query, cancellationToken);
        return new(AccessOutcome.Succeeded, page.Map(ToResponse));
    }

    /// <summary>
    /// 簽發下載連結；每次都重新檢查所屬資料的權限。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="fileId">檔案對外識別碼。</param>
    /// <param name="inline">是否在瀏覽器內顯示。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>下載連結。</returns>
    public async Task<AccessResult<DownloadUrlResponse>> DownloadUrlAsync(Actor actor, Guid fileId, bool inline, CancellationToken cancellationToken)
    {
        if (!settings.Value.IsConfigured)
        {
            return _notConfigured.As<DownloadUrlResponse>();
        }

        var (row, error) = await FindVisibleAsync(actor, fileId, write: false, cancellationToken);
        if (row is null)
        {
            return error!.As<DownloadUrlResponse>();
        }

        var token = tokens.ForDownload(row.File, inline);
        return new(AccessOutcome.Succeeded, new DownloadUrlResponse($"{settings.Value.PublicPath}/files/{row.File.PublicId}?token={token.Token}", token.ExpiresAt));
    }

    /// <summary>
    /// 刪除附件（軟刪除）；檔案本體保留一段期間後由清理工作清除。
    /// </summary>
    /// <param name="actor">操作者。</param>
    /// <param name="fileId">檔案對外識別碼。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>刪除結果。</returns>
    public async Task<AccessResult> DeleteAsync(Actor actor, Guid fileId, CancellationToken cancellationToken)
    {
        var (row, error) = await FindVisibleAsync(actor, fileId, write: true, cancellationToken);
        if (row is null)
        {
            return error!;
        }

        repository.Remove(row.File);
        audit.Record(new AuditEntry(actor, "file.delete", "file", row.File.PublicId.ToString(), $"刪除附件 {row.File.OriginalName}", Before: ToResponse(row)));
        await repository.SaveChangesAsync(cancellationToken);
        return AccessResult.Ok;
    }

    /// <summary>
    /// 檔案服務回呼：核對大小後把檔案標成 ready。重送相同內容時視為成功；已刪除、大小不符或內容不同時拒絕，檔案服務會移除剛存的物件。
    /// </summary>
    /// <param name="fileId">檔案對外識別碼。</param>
    /// <param name="request">實際大小與雜湊。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>確認結果。</returns>
    public async Task<AccessResult> CompleteAsync(Guid fileId, FileCompletedRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var file = await repository.FindForCallbackAsync(fileId, cancellationToken);
        if (file is null || file.DeletedAt is not null)
        {
            return new(AccessOutcome.NotFound, "找不到這個上傳", ErrorCode: "file.not_found");
        }

        if (file.Status == FileStatus.Ready)
        {
            return file.Sha256 == request.Sha256 ? AccessResult.Ok : new(AccessOutcome.Conflict, "這個檔案已經上傳完成", ErrorCode: "file.already_completed");
        }

        if (file.SizeBytes != request.SizeBytes)
        {
            return new(AccessOutcome.Invalid, "檔案大小與宣告不符", ErrorCode: "file.size_mismatch");
        }

        file.Status = FileStatus.Ready;
        file.Sha256 = request.Sha256;
        file.CompletedAt = clock.GetUtcNow().UtcDateTime;
        await repository.SaveChangesAsync(cancellationToken);
        return AccessResult.Ok;
    }

    /// <summary>找操作者看得到的已完成檔案；write 為 true 時還要有上傳刪除權限。</summary>
    private async Task<(FileRow? Row, AccessResult? Error)> FindVisibleAsync(Actor actor, Guid fileId, bool write, CancellationToken cancellationToken)
    {
        var notFound = new AccessResult(AccessOutcome.NotFound, "找不到這個附件", ErrorCode: "file.not_found");
        var row = await repository.FindAsync(fileId, cancellationToken);
        if (row is null || row.File.Status != FileStatus.Ready)
        {
            return (null, notFound);
        }

        var access = await CheckOwnerAsync(actor, row.Attachment.OwnerType, row.Attachment.OwnerId, cancellationToken);
        if (!access.CanRead || (access.OnlyOwnFiles && row.File.CreatedBy != actor.UserId))
        {
            // 看不到的附件一律當作不存在，不透露它存在與否
            return (null, notFound);
        }

        return write && !access.CanWrite
            ? (null, new AccessResult(AccessOutcome.Forbidden, "您不能刪除這筆資料的附件", ErrorCode: "file.owner_forbidden"))
            : (row, null);
    }

    /// <summary>依類型找業務資料的附件授權；沒有註冊的類型一律沒有權限。</summary>
    private async Task<FileOwnerAccess> CheckOwnerAsync(Actor actor, string ownerType, long ownerId, CancellationToken cancellationToken) =>
        owners.FirstOrDefault(owner => owner.OwnerType == ownerType) is { } policy
            ? await policy.CheckAsync(actor, ownerId, cancellationToken)
            : FileOwnerAccess.None;

    /// <summary>組出上傳授權。</summary>
    private UploadTicketResponse Ticket(FileEntity file)
    {
        var token = tokens.ForUpload(file);
        var chunked = file.UploadMode == FileUploadMode.Chunked;
        var url = chunked ? $"{settings.Value.PublicPath}/chunked/{file.PublicId}" : $"{settings.Value.PublicPath}/uploads/{file.PublicId}";
        return new UploadTicketResponse(file.PublicId, chunked ? "chunked" : "single", url, token.Token, token.ExpiresAt, chunked ? tokens.ChunkBytes : 0);
    }

    /// <summary>轉成列表契約。</summary>
    private static FileResponse ToResponse(FileRow row) =>
        new(row.File.PublicId, row.File.OriginalName, row.File.ContentType, row.File.SizeBytes, row.Attachment.Category, row.File.CreatedBy, row.File.CreatedAt);
}

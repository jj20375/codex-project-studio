using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Modules.Access;

namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>
/// 附件：列出、開始上傳、換發上傳 token、取得下載連結與刪除。檔案本體不經過 API，由瀏覽器帶 token 直接與檔案服務往來。
/// </summary>
/// <param name="service">附件規則。</param>
[ApiController]
[Route("api/files")]
[Authorize]
public sealed class FilesController(FilesService service) : ControllerBase
{
    /// <summary>
    /// 列出某筆業務資料已完成的附件。
    /// </summary>
    /// <param name="owner">業務資料類型與識別碼。</param>
    /// <param name="query">搜尋（檔名）、排序（created_at、original_name、size_bytes）與分頁。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>這一頁的附件。</returns>
    [HttpGet]
    [Authorize(Policy = FilePermissionGroup.FileRead)]
    public async Task<ActionResult<PagedResult<FileResponse>>> List([FromQuery] FileOwnerQuery owner, [FromQuery] ListQuery query, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.ListAsync(actor, owner, query, cancellationToken);
        return result.Value is { } page ? page : this.ToProblem(result);
    }

    /// <summary>
    /// 開始單次上傳。
    /// </summary>
    /// <param name="request">檔名、大小與所屬資料。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>上傳授權。</returns>
    [HttpPost("uploads")]
    [Authorize(Policy = FilePermissionGroup.FileCreate)]
    public async Task<ActionResult<UploadTicketResponse>> BeginUpload(BeginUploadRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.BeginUploadAsync(actor, request, FileUploadMode.Single, cancellationToken);
        return result.Value is { } ticket ? ticket : this.ToProblem(result);
    }

    /// <summary>
    /// 換發上傳 token，供中斷後續傳。
    /// </summary>
    /// <param name="fileId">檔案對外識別碼。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>新的上傳授權。</returns>
    [HttpPost("{fileId:guid}/upload-token")]
    [Authorize(Policy = FilePermissionGroup.FileCreate)]
    public async Task<ActionResult<UploadTicketResponse>> RenewUpload(Guid fileId, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.RenewUploadAsync(actor, fileId, cancellationToken);
        return result.Value is { } ticket ? ticket : this.ToProblem(result);
    }

    /// <summary>
    /// 取得下載連結（短效）。
    /// </summary>
    /// <param name="fileId">檔案對外識別碼。</param>
    /// <param name="inline">是否在瀏覽器內顯示（圖片與 PDF）。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>下載連結。</returns>
    [HttpGet("{fileId:guid}/download-url")]
    [Authorize(Policy = FilePermissionGroup.FileRead)]
    public async Task<ActionResult<DownloadUrlResponse>> DownloadUrl(Guid fileId, [FromQuery] bool inline, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.DownloadUrlAsync(actor, fileId, inline, cancellationToken);
        return result.Value is { } url ? url : this.ToProblem(result);
    }

    /// <summary>
    /// 刪除附件。
    /// </summary>
    /// <param name="fileId">檔案對外識別碼。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>成功為 204。</returns>
    [HttpDelete("{fileId:guid}")]
    [Authorize(Policy = FilePermissionGroup.FileDelete)]
    public async Task<IActionResult> Delete(Guid fileId, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.DeleteAsync(actor, fileId, cancellationToken);
        return result.Outcome == AccessOutcome.Succeeded ? NoContent() : this.ToProblem(result);
    }
}

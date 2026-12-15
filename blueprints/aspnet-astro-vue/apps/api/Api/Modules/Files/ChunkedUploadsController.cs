using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Modules.Access;

namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>
/// 分段上傳（分段上傳能力）：與單次上傳共用同一套權限、檔案類型與完成確認，只是 token 改為分段用途並附上每段大小。
/// 分段的進度與續傳狀態由檔案服務保存，不寫資料庫；token 過期時以 POST api/files/{fileId}/upload-token 換發後續傳。
/// </summary>
/// <param name="service">附件規則。</param>
[ApiController]
[Route("api/files/chunked-uploads")]
[Authorize]
public sealed class ChunkedUploadsController(FilesService service) : ControllerBase
{
    /// <summary>
    /// 開始分段上傳。
    /// </summary>
    /// <param name="request">檔名、大小與所屬資料。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>上傳授權，含分段大小。</returns>
    [HttpPost]
    [Authorize(Policy = FilePermissionGroup.FileCreate)]
    public async Task<ActionResult<UploadTicketResponse>> Begin(BeginUploadRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.BeginUploadAsync(actor, request, FileUploadMode.Chunked, cancellationToken);
        return result.Value is { } ticket ? ticket : this.ToProblem(result);
    }
}

using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using {{projectName.pascal}}.Api.Modules.Access;

namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>
/// 只給檔案服務呼叫的內部端點：以共用秘密（固定時間比對）驗證，不接受使用者登入。部署時 web 的 nginx 對外封鎖 /api/internal/。
/// </summary>
/// <param name="service">附件規則。</param>
/// <param name="settings">檔案服務設定。</param>
[ApiController]
[Route("api/internal/files")]
[AllowAnonymous]
public sealed class FileCallbackController(FilesService service, IOptions<MediaSettings> settings) : ControllerBase
{
    /// <summary>回呼帶秘密的標頭名稱。</summary>
    public const string SecretHeader = "X-Media-Callback-Secret";

    /// <summary>
    /// 檔案服務確認檔案已存好。
    /// </summary>
    /// <param name="fileId">檔案對外識別碼。</param>
    /// <param name="request">實際大小與雜湊。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>確認成功為 204；秘密不符為 401；已刪除、大小不符或內容不同為 4xx，檔案服務會移除物件。</returns>
    [HttpPost("{fileId:guid}/completed")]
    public async Task<IActionResult> Completed(Guid fileId, FileCompletedRequest request, CancellationToken cancellationToken)
    {
        if (!Authorized())
        {
            return Unauthorized();
        }

        var result = await service.CompleteAsync(fileId, request, cancellationToken);
        return result.Outcome == AccessOutcome.Succeeded ? NoContent() : this.ToProblem(result);
    }

    /// <summary>比對回呼秘密；沒有設定秘密時一律拒絕。</summary>
    private bool Authorized()
    {
        var expected = settings.Value.CallbackSecret;
        var given = Request.Headers[SecretHeader].ToString();
        return settings.Value.IsConfigured && expected is not null
            && CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(given), Encoding.UTF8.GetBytes(expected));
    }
}

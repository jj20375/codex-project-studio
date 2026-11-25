using Microsoft.AspNetCore.Mvc;

namespace {{projectName.pascal}}.Api.Modules.Status;

/// <summary>
/// 服務狀態的 HTTP 入口。
/// </summary>
/// <param name="service">狀態業務邏輯。</param>
[ApiController]
[Route("api/status")]
public sealed class StatusController(StatusService service) : ControllerBase
{
    /// <summary>
    /// 回傳服務與資料庫狀態；資料庫無法連線時仍回 200，由內容區分。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>服務狀態。</returns>
    [HttpGet]
    public Task<StatusResponse> Get(CancellationToken cancellationToken) => service.GetAsync(cancellationToken);
}

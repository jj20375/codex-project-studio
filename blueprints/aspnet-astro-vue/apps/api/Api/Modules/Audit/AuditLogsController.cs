using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Audit;

/// <summary>
/// 稽核紀錄查詢；只能讀，沒有修改與刪除的端點。
/// </summary>
/// <param name="service">稽核紀錄的查詢規則。</param>
[ApiController]
[Route("api/audit-logs")]
[Authorize(Policy = Permissions.AuditLogRead)]
public sealed class AuditLogsController(AuditService service) : ControllerBase
{
    /// <summary>
    /// 由新到舊列出稽核紀錄。
    /// </summary>
    /// <param name="beforeId">往前翻頁的起點（上一頁最後一筆的識別碼）。</param>
    /// <param name="take">要幾筆，預設 50、最多 200。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>紀錄清單。</returns>
    [HttpGet]
    public Task<IReadOnlyList<AuditLogResponse>> List([FromQuery] long? beforeId, [FromQuery] int take = 50, CancellationToken cancellationToken = default) =>
        service.ListAsync(beforeId, take, cancellationToken);
}

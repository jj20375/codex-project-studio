using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Http;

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
    /// 依列表條件查詢稽核紀錄，預設由新到舊。
    /// </summary>
    /// <param name="query">列表條件：keyword 比對動作代號、操作者與摘要；sort 可用 created_at、action。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>這一頁的紀錄與總筆數；條件超出範圍為 400。</returns>
    [HttpGet]
    public Task<PagedResult<AuditLogResponse>> List([FromQuery] ListQuery query, CancellationToken cancellationToken) =>
        service.ListAsync(query, cancellationToken);
}

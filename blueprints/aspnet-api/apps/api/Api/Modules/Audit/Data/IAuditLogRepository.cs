using {{projectName.pascal}}.Api.Infrastructure.Http;

namespace {{projectName.pascal}}.Api.Modules.Audit.Data;

/// <summary>
/// 稽核紀錄的查詢；只讀，紀錄由 <see cref="IAuditTrail"/> 寫入。
/// </summary>
public interface IAuditLogRepository
{
    /// <summary>
    /// 依列表條件查詢目前租戶的紀錄；關鍵字比對動作代號、操作者名稱與摘要，可排序 created_at、action，預設由新到舊。
    /// </summary>
    /// <param name="query">列表條件。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這一頁的紀錄（不追蹤）與總筆數。</returns>
    Task<PagedResult<AuditLogEntity>> ListAsync(ListQuery query, CancellationToken cancellationToken);
}

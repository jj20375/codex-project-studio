using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Modules.Audit.Data;

namespace {{projectName.pascal}}.Api.Modules.Audit;

/// <summary>
/// 稽核紀錄的查詢規則。
/// </summary>
/// <param name="repository">稽核紀錄資料來源。</param>
public sealed class AuditService(IAuditLogRepository repository)
{
    /// <summary>
    /// 依列表條件查詢紀錄，預設由新到舊。
    /// </summary>
    /// <param name="query">列表條件。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這一頁的紀錄與總筆數。</returns>
    public async Task<PagedResult<AuditLogResponse>> ListAsync(ListQuery query, CancellationToken cancellationToken) =>
        (await repository.ListAsync(query, cancellationToken))
            .Map(log => new AuditLogResponse(log.Id, log.ActorName, log.Action, log.TargetType, log.TargetId, log.Summary, log.BeforeJson, log.AfterJson, log.CreatedAt));
}

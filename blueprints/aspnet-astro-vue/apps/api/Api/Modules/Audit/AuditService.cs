using {{projectName.pascal}}.Api.Modules.Audit.Data;

namespace {{projectName.pascal}}.Api.Modules.Audit;

/// <summary>
/// 稽核紀錄的查詢規則。
/// </summary>
/// <param name="repository">稽核紀錄資料來源。</param>
public sealed class AuditService(IAuditLogRepository repository)
{
    /// <summary>每頁最多幾筆。</summary>
    public const int MaxPageSize = 200;

    /// <summary>
    /// 列出紀錄，由新到舊。
    /// </summary>
    /// <param name="beforeId">往前翻頁的起點；第一頁為 null。</param>
    /// <param name="take">要幾筆，超過上限時以上限為準。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>紀錄清單。</returns>
    public async Task<IReadOnlyList<AuditLogResponse>> ListAsync(long? beforeId, int take, CancellationToken cancellationToken)
    {
        var logs = await repository.ListAsync(beforeId, Math.Clamp(take, 1, MaxPageSize), cancellationToken);
        return [.. logs.Select(log => new AuditLogResponse(log.Id, log.ActorName, log.Action, log.TargetType, log.TargetId, log.Summary, log.BeforeJson, log.AfterJson, log.CreatedAt))];
    }
}

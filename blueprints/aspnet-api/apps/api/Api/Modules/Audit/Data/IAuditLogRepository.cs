namespace {{projectName.pascal}}.Api.Modules.Audit.Data;

/// <summary>
/// 稽核紀錄的查詢；只讀，紀錄由 <see cref="IAuditTrail"/> 寫入。
/// </summary>
public interface IAuditLogRepository
{
    /// <summary>
    /// 依時間由新到舊列出目前租戶的紀錄。
    /// </summary>
    /// <param name="beforeId">只列出識別碼小於它的紀錄（往前翻頁）；第一頁為 null。</param>
    /// <param name="take">最多幾筆。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>紀錄（不追蹤）。</returns>
    Task<IReadOnlyList<AuditLogEntity>> ListAsync(long? beforeId, int take, CancellationToken cancellationToken);
}

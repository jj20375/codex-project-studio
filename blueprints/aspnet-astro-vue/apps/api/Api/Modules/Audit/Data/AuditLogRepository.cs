using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.Audit.Data;

/// <summary>
/// 以 EF Core 查詢稽核紀錄；租戶範圍由資料庫內容的查詢過濾器處理。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class AuditLogRepository(AppDbContext db) : IAuditLogRepository
{
    /// <summary>稽核紀錄可排序的欄位；同一時間的紀錄再依識別碼排序，分頁才穩定。</summary>
    private static readonly SortColumns<AuditLogEntity> _sortColumns = new SortColumns<AuditLogEntity>("created_at", defaultDesc: true)
        .Add("created_at", log => log.CreatedAt)
        .Add("action", log => log.Action);

    /// <inheritdoc />
    public async Task<PagedResult<AuditLogEntity>> ListAsync(ListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var logs = db.AuditLogs.AsNoTracking();
        if (query.Term is { } term)
        {
            logs = logs.Where(log => log.Action.ToLower().Contains(term) || log.ActorName.ToLower().Contains(term) || log.Summary.ToLower().Contains(term));
        }

        return await _sortColumns.Apply(logs, query).ThenByDescending(log => log.Id).ToPageAsync(query, cancellationToken);
    }
}

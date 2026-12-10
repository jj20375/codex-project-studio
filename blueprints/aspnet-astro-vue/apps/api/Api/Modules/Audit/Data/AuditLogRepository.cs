using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.Audit.Data;

/// <summary>
/// 以 EF Core 查詢稽核紀錄；租戶範圍由資料庫內容的查詢過濾器處理。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class AuditLogRepository(AppDbContext db) : IAuditLogRepository
{
    /// <inheritdoc />
    public async Task<IReadOnlyList<AuditLogEntity>> ListAsync(long? beforeId, int take, CancellationToken cancellationToken) =>
        await db.AuditLogs.AsNoTracking()
            .Where(log => beforeId == null || log.Id < beforeId)
            .OrderByDescending(log => log.Id)
            .Take(take)
            .ToListAsync(cancellationToken);
}

using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.Status.Data;

/// <summary>
/// 以 EF Core 檢查資料庫連線。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class StatusRepository(AppDbContext db) : IStatusRepository
{
    /// <inheritdoc />
    public Task<bool> CanConnectAsync(CancellationToken cancellationToken) => db.Database.CanConnectAsync(cancellationToken);
}

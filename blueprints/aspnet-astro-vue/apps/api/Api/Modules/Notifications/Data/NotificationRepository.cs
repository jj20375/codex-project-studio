using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.Notifications.Data;

/// <summary>
/// 以 EF Core 存取站內通知；租戶由查詢過濾器處理，只有保留期限的清理跨租戶（明確以 IgnoreQueryFilters 標示）。
/// </summary>
/// <param name="db">資料庫內容。</param>
/// <param name="clock">時間來源（批次更新不經過儲存時的時間欄位處理，自己寫入 updated_at）。</param>
public sealed class NotificationRepository(AppDbContext db, TimeProvider clock) : INotificationRepository
{
    /// <inheritdoc />
    public async Task<IReadOnlyList<NotificationHeader>> ListHeadersAsync(long userId, int take, CancellationToken cancellationToken) =>
        await db.Set<NotificationEntity>().AsNoTracking()
            .Where(notification => notification.UserId == userId)
            .OrderByDescending(notification => notification.CreatedAt).ThenByDescending(notification => notification.Id)
            .Take(take)
            .Select(notification => new NotificationHeader(notification.Id, notification.PermissionCode, notification.ResourceType, notification.ResourceId, notification.ReadAt != null))
            .ToListAsync(cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlyList<NotificationEntity>> FindManyAsync(long userId, IReadOnlyCollection<long> ids, CancellationToken cancellationToken) =>
        await db.Set<NotificationEntity>().AsNoTracking()
            .Where(notification => notification.UserId == userId && ids.Contains(notification.Id))
            .ToListAsync(cancellationToken);

    /// <inheritdoc />
    public Task<int> MarkReadAsync(long userId, IReadOnlyCollection<long>? ids, DateTime now, CancellationToken cancellationToken)
    {
        var rows = db.Set<NotificationEntity>().Where(notification => notification.UserId == userId && notification.ReadAt == null);
        if (ids is not null)
        {
            rows = rows.Where(notification => ids.Contains(notification.Id));
        }

        var updatedAt = clock.GetUtcNow().UtcDateTime;
        return rows.ExecuteUpdateAsync(setters => setters
            .SetProperty(notification => notification.ReadAt, now)
            .SetProperty(notification => notification.UpdatedAt, updatedAt)
            .SetProperty(notification => notification.UpdatedBy, userId), cancellationToken);
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<long>> ActiveUserIdsAsync(IReadOnlyCollection<long> userIds, CancellationToken cancellationToken) =>
        await db.Users.AsNoTracking()
            .Where(user => userIds.Contains(user.Id) && user.IsActive)
            .Select(user => user.Id)
            .ToListAsync(cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlySet<long>> UsersWithDedupeKeyAsync(IReadOnlyCollection<long> userIds, string dedupeKey, CancellationToken cancellationToken) =>
        (await db.Set<NotificationEntity>().AsNoTracking()
            .Where(notification => userIds.Contains(notification.UserId) && notification.DedupeKey == dedupeKey)
            .Select(notification => notification.UserId)
            .ToListAsync(cancellationToken)).ToHashSet();

    /// <inheritdoc />
    public async Task AddAsync(IReadOnlyCollection<NotificationEntity> notifications, CancellationToken cancellationToken)
    {
        db.Set<NotificationEntity>().AddRange(notifications);
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <inheritdoc />
    public Task<int> DeleteOlderThanAsync(DateTime createdBefore, CancellationToken cancellationToken) =>
        // 保留期限對所有租戶一致，背景工作沒有登入者，所以跨租戶刪除
        db.Set<NotificationEntity>().IgnoreQueryFilters()
            .Where(notification => notification.CreatedAt < createdBefore)
            .ExecuteDeleteAsync(cancellationToken);
}

using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Diagnostics;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 儲存時統一寫入稽核欄位：新增填 created_at／updated_at（與 created_by／updated_by），修改更新 updated_at／updated_by，
/// 對 <see cref="ISoftDeletable"/> 的刪除改成填 deleted_at／deleted_by 的軟刪除。建立時間與建立者在新增後不能被改寫。
/// 操作者只來自已驗證的登入，不採信請求內容；沒有登入者（命令列、背景工作、登入流程）時為 null。
/// </summary>
/// <param name="timeProvider">時間來源；測試以固定時鐘取代。</param>
/// <param name="accessor">目前的 HTTP 請求，用來讀取登入者。</param>
public sealed class AuditStampInterceptor(TimeProvider timeProvider, IHttpContextAccessor accessor) : SaveChangesInterceptor
{
    /// <inheritdoc />
    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        Apply(eventData?.Context);
        return base.SavingChanges(eventData!, result);
    }

    /// <inheritdoc />
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
    {
        Apply(eventData?.Context);
        return base.SavingChangesAsync(eventData!, result, cancellationToken);
    }

    /// <summary>依每筆變更的狀態寫入稽核欄位。</summary>
    private void Apply(DbContext? context)
    {
        if (context is null)
        {
            return;
        }

        var now = timeProvider.GetUtcNow().UtcDateTime;
        var actor = accessor.HttpContext?.User is { } user ? AuthClaims.UserId(user) : null;
        foreach (var entry in context.ChangeTracker.Entries().ToList())
        {
            switch (entry.State)
            {
                case EntityState.Added:
                    Stamp(entry, now, actor, added: true);
                    break;
                case EntityState.Modified:
                    Stamp(entry, now, actor, added: false);
                    break;
                case EntityState.Deleted when entry.Entity is ISoftDeletable deletable:
                    entry.State = EntityState.Modified;
                    deletable.DeletedAt = now;
                    deletable.DeletedBy = actor;
                    Stamp(entry, now, actor, added: false);
                    break;
            }
        }
    }

    /// <summary>寫入新增或修改的時間與操作者；修改時保留原本的建立時間與建立者。</summary>
    private static void Stamp(EntityEntry entry, DateTime now, long? actor, bool added)
    {
        if (entry.Entity is IHasTimestamps timestamps)
        {
            if (added)
            {
                // 匯入或搬移資料時可以帶入原本的建立時間；沒有指定才用現在
                if (timestamps.CreatedAt == default)
                {
                    timestamps.CreatedAt = now;
                }

                timestamps.UpdatedAt = timestamps.CreatedAt;
            }
            else
            {
                entry.Property(nameof(IHasTimestamps.CreatedAt)).IsModified = false;
                timestamps.UpdatedAt = now;
            }
        }

        if (entry.Entity is IHasActors actors)
        {
            if (added)
            {
                actors.CreatedBy ??= actor;
                actors.UpdatedBy = actors.CreatedBy;
            }
            else
            {
                entry.Property(nameof(IHasActors.CreatedBy)).IsModified = false;
                actors.UpdatedBy = actor;
            }
        }
    }
}

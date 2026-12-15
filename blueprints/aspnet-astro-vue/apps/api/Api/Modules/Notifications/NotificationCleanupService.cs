using Microsoft.Extensions.Options;
using {{projectName.pascal}}.Api.Modules.Notifications.Data;

namespace {{projectName.pascal}}.Api.Modules.Notifications;

/// <summary>
/// 定期刪除超過保留天數的通知，讓通知表與列表查詢維持在固定大小。
/// </summary>
/// <param name="scopes">每次執行建立新的服務範圍。</param>
/// <param name="settings">保留天數與執行間隔。</param>
/// <param name="clock">時間來源。</param>
/// <param name="logger">記錄清理結果。</param>
public sealed partial class NotificationCleanupService(IServiceScopeFactory scopes, IOptions<NotificationSettings> settings, TimeProvider clock, ILogger<NotificationCleanupService> logger) : BackgroundService
{
    /// <summary>
    /// 執行一次清理。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>刪除筆數。</returns>
    public async Task<int> RunOnceAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var before = clock.GetUtcNow().UtcDateTime.AddDays(-Math.Max(1, settings.Value.RetentionDays));
        return await scope.ServiceProvider.GetRequiredService<INotificationRepository>().DeleteOlderThanAsync(before, cancellationToken);
    }

    /// <inheritdoc />
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(Math.Max(1, settings.Value.CleanupMinutes)));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                var deleted = await RunOnceAsync(stoppingToken);
                if (deleted > 0)
                {
                    LogDeleted(deleted);
                }
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                LogCleanupFailed(exception);
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "已刪除 {Count} 則超過保留期限的通知")]
    private partial void LogDeleted(int count);

    [LoggerMessage(Level = LogLevel.Warning, Message = "通知清理失敗，下次再試")]
    private partial void LogCleanupFailed(Exception exception);
}

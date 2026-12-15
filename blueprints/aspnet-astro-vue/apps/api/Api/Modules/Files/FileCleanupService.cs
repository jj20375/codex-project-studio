using System.Net.Http.Json;
using Microsoft.Extensions.Options;
using {{projectName.pascal}}.Api.Modules.Files.Data;

namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>
/// 孤兒檔案清理：逾時仍未完成的上傳標成刪除；已刪除的檔案在保留期後（從未完成的立即）請檔案服務清除物件，成功後記下 purged_at。
/// 檔案服務暫時無法連線時下次再試，不影響 API 其他功能。
/// </summary>
/// <param name="repository">檔案資料。</param>
/// <param name="http">呼叫檔案服務內部端點的用戶端。</param>
/// <param name="settings">檔案服務設定。</param>
/// <param name="clock">時間來源。</param>
/// <param name="logger">記錄。</param>
public sealed partial class FileCleaner(IFileRepository repository, HttpClient http, IOptions<MediaSettings> settings, TimeProvider clock, ILogger<FileCleaner> logger)
{
    /// <summary>每批處理的筆數，也是一次清除請求的物件數上限。</summary>
    private const int BatchSize = 200;

    /// <summary>
    /// 執行一次清理。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這次清除的物件數。</returns>
    public async Task<int> RunAsync(CancellationToken cancellationToken)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        var stale = await repository.ListStaleUploadsAsync(now.AddHours(-settings.Value.StaleUploadHours), BatchSize, cancellationToken);
        foreach (var file in stale)
        {
            repository.Remove(file);
        }

        await repository.SaveChangesAsync(cancellationToken);
        if (!settings.Value.IsConfigured)
        {
            return 0;
        }

        var purgeable = await repository.ListPurgeableAsync(now.AddDays(-settings.Value.PurgeAfterDays), BatchSize, cancellationToken);
        if (purgeable.Count == 0)
        {
            return 0;
        }

        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(new Uri(settings.Value.InternalUrl), "/internal/objects/purge"))
        {
            Content = JsonContent.Create(new { keys = purgeable.Select(file => file.StorageKey).ToArray() }),
        };
        request.Headers.Add(FileCallbackController.SecretHeader, settings.Value.CallbackSecret);
        using var response = await http.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            LogPurgeFailed((int)response.StatusCode);
            return 0;
        }

        foreach (var file in purgeable)
        {
            file.PurgedAt = now;
        }

        await repository.SaveChangesAsync(cancellationToken);
        return purgeable.Count;
    }

    /// <summary>記錄檔案服務拒絕清除請求；這批物件下次再試。</summary>
    [LoggerMessage(Level = LogLevel.Warning, Message = "檔案服務清除物件失敗：HTTP {Status}，下次再試")]
    private partial void LogPurgeFailed(int status);
}

/// <summary>
/// 定期執行 <see cref="FileCleaner"/> 的背景工作；啟動後先等一個間隔，避免與部署時的 migration 搶資料庫。
/// </summary>
/// <param name="scopes">建立每次執行的服務範圍。</param>
/// <param name="settings">檔案服務設定。</param>
/// <param name="logger">記錄。</param>
public sealed partial class FileCleanupService(IServiceScopeFactory scopes, IOptions<MediaSettings> settings, ILogger<FileCleanupService> logger) : BackgroundService
{
    /// <inheritdoc />
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(Math.Max(1, settings.Value.CleanupMinutes)));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var purged = await scope.ServiceProvider.GetRequiredService<FileCleaner>().RunAsync(stoppingToken);
                if (purged > 0)
                {
                    LogPurged(purged);
                }
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                LogCleanupFailed(exception);
            }
        }
    }

    /// <summary>記錄這次清除的物件數。</summary>
    [LoggerMessage(Level = LogLevel.Information, Message = "已清除 {Count} 個作廢的檔案")]
    private partial void LogPurged(int count);

    /// <summary>記錄清理失敗；下一個間隔再試，不讓背景工作結束。</summary>
    [LoggerMessage(Level = LogLevel.Warning, Message = "檔案清理失敗，下次再試")]
    private partial void LogCleanupFailed(Exception exception);
}

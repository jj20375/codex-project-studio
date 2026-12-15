using Microsoft.EntityFrameworkCore;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 套用資料庫 migration 的命令列指令（部署時由 deploy.sh --migrate 以一次性容器執行：<c>dotnet Api.dll migrate</c>）。
/// 不在 API 啟動時自動套用：重啟容器不該悄悄改資料庫結構，必須由部署的人明確決定。
/// </summary>
public static class MigrateCommand
{
    /// <summary>觸發這個指令的第一個參數。</summary>
    public const string Name = "migrate";

    /// <summary>
    /// 列出待套用的 migration 並依序套用；已是最新時不做任何事。
    /// </summary>
    /// <param name="services">已建立好的服務容器。</param>
    /// <returns>結束碼：0 成功、1 失敗。</returns>
    public static async Task<int> RunAsync(IServiceProvider services)
    {
        await using var scope = services.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<AppDbContext>().Database;
        try
        {
            var pending = (await database.GetPendingMigrationsAsync()).ToList();
            if (pending.Count == 0)
            {
                await Console.Out.WriteLineAsync("資料庫已是最新，沒有待套用的 migration");
                return 0;
            }

            foreach (var migration in pending)
            {
                await Console.Out.WriteLineAsync($"套用 {migration}");
            }

            await database.MigrateAsync();
            await Console.Out.WriteLineAsync($"已套用 {pending.Count} 個 migration");
            return 0;
        }
        catch (Exception exception) when (exception is InvalidOperationException or DbUpdateException or System.Data.Common.DbException)
        {
            await Console.Error.WriteLineAsync($"套用 migration 失敗：{exception.Message}");
            return 1;
        }
    }
}

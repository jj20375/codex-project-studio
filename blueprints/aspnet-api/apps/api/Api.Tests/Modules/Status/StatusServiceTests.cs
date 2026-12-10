using {{projectName.pascal}}.Api.Modules.Status;
using {{projectName.pascal}}.Api.Modules.Status.Data;

namespace {{projectName.pascal}}.Api.Tests.Modules.Status;

/// <summary>
/// 驗證狀態 Service 依資料庫連線結果回報狀態，並使用注入的時間。
/// </summary>
public sealed class StatusServiceTests
{
    [Theory]
    [InlineData(true, DatabaseState.Ok)]
    [InlineData(false, DatabaseState.Unavailable)]
    public async Task GetAsync_ReportsDatabaseState(bool connected, DatabaseState expected)
    {
        var now = new DateTimeOffset(2026, 1, 2, 3, 4, 5, TimeSpan.Zero);
        var service = new StatusService(new FakeStatusRepository(connected), new FixedTimeProvider(now));

        var result = await service.GetAsync(TestContext.Current.CancellationToken);

        Assert.Equal(StatusService.ServiceName, result.Service);
        Assert.Equal(expected, result.Database);
        Assert.Equal(now, result.CheckedAt);
    }

    /// <summary>不連資料庫的假資料來源。</summary>
    private sealed class FakeStatusRepository(bool connected) : IStatusRepository
    {
        public Task<bool> CanConnectAsync(CancellationToken cancellationToken) => Task.FromResult(connected);
    }

    /// <summary>固定時間，讓結果可以比對。</summary>
    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}

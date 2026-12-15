using System.Net;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using {{projectName.pascal}}.Api.Infrastructure.Realtime;
using {{projectName.pascal}}.Api.Modules.Access;
using {{projectName.pascal}}.Api.Modules.Realtime;

namespace {{projectName.pascal}}.Api.Tests.Modules.Realtime;

/// <summary>
/// 驗證即時推送：必須以登入 token 連線、推送只到指定使用者（與同租戶），token 只在 Hub 路徑接受查詢字串。
/// </summary>
public sealed class RealtimeHubTests : IDisposable
{
    private const string Password = "correct horse battery";

    private readonly ApiFactory _factory = new();

    public RealtimeHubTests() => _factory.CreateSchema();

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task Push_ReachesOnlyTheTargetedUser()
    {
        var adminId = await _factory.SeedUserAsync("admin@example.com", Password);
        await _factory.SeedUserAsync("staff@example.com", Password, SeedRoles.Staff);
        var adminInbox = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var staffInbox = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        await using var admin = await ConnectAsync("admin@example.com", title => adminInbox.TrySetResult(title));
        await using var staff = await ConnectAsync("staff@example.com", title => staffInbox.TrySetResult(title));

        var push = _factory.Services.GetRequiredService<IRealtimePush>();
        Assert.IsType<SignalRRealtimePush>(push);
        await push.ToUsersAsync([adminId], "test.event", new { title = "只給管理員" }, TestContext.Current.CancellationToken);

        Assert.Equal("只給管理員", await adminInbox.Task.WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken));
        await Task.Delay(300, TestContext.Current.CancellationToken);
        Assert.False(staffInbox.Task.IsCompleted);

        await push.ToTenantAsync(_factory.TenantId, "test.event", new { title = "全租戶" }, TestContext.Current.CancellationToken);
        Assert.Equal("全租戶", await staffInbox.Task.WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task Hub_RequiresALoginToken_AndQueryTokensWorkOnlyOnTheHubPath()
    {
        await _factory.SeedUserAsync("admin@example.com", Password);
        var raw = _factory.CreateRawClient();
        var token = (await _factory.LoginBrowserAsync("admin@example.com", Password)).DefaultRequestHeaders.Authorization!.Parameter!;

        Assert.Equal(HttpStatusCode.Unauthorized, (await raw.PostAsync(new Uri($"{RealtimeModule.HubPath}/negotiate?negotiateVersion=1", UriKind.Relative), null, TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await raw.PostAsync(new Uri($"{RealtimeModule.HubPath}/negotiate?negotiateVersion=1&access_token=forged", UriKind.Relative), null, TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await raw.PostAsync(new Uri($"{RealtimeModule.HubPath}/negotiate?negotiateVersion=1&access_token={token}", UriKind.Relative), null, TestContext.Current.CancellationToken)).StatusCode);
        // 其他端點不接受查詢字串裡的 token，避免 token 出現在一般網址與紀錄中
        Assert.Equal(HttpStatusCode.Unauthorized, (await raw.GetAsync(new Uri($"/api/auth/me?access_token={token}", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
    }

    /// <summary>以登入 token 連上 Hub（測試主機不支援 WebSocket，改用 long polling，驗證流程相同）。</summary>
    private async Task<HubConnection> ConnectAsync(string email, Action<string> onTitle)
    {
        var token = (await _factory.LoginBrowserAsync(email, Password)).DefaultRequestHeaders.Authorization!.Parameter!;
        var connection = new HubConnectionBuilder()
            .WithUrl(new Uri(_factory.Server.BaseAddress, RealtimeModule.HubPath), options =>
            {
                options.HttpMessageHandlerFactory = _ => _factory.Server.CreateHandler();
                options.Transports = HttpTransportType.LongPolling;
                options.AccessTokenProvider = () => Task.FromResult<string?>(token);
            })
            .Build();
        connection.On<TitlePayload>("test.event", payload => onTitle(payload.Title));
        await connection.StartAsync(TestContext.Current.CancellationToken);
        return connection;
    }

    /// <summary>測試事件的內容。</summary>
    /// <param name="Title">標題。</param>
    private sealed record TitlePayload(string Title);
}

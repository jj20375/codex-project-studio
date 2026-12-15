using System.Net;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using {{projectName.pascal}}.Api.Infrastructure.Realtime;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;
using {{projectName.pascal}}.Api.Modules.Access;
using {{projectName.pascal}}.Api.Modules.Notifications;

namespace {{projectName.pascal}}.Api.Tests.Modules.Notifications;

/// <summary>
/// 驗證站內通知：只寫給符合權限的收件人、查詢時依目前權限再過濾、已讀未讀與未讀數、去重、推送只送給實際收件人、保留期限清理。
/// </summary>
public sealed class NotificationApiTests : IDisposable
{
    private const string Password = "correct horse battery";

    /// <summary>測試角色的權限。</summary>
    private static readonly string[] _userRead = ["user.read"];

    private readonly TestClock _clock = new();
    private readonly RecordingPush _push = new();
    private readonly ApiFactory _factory;

    public NotificationApiTests()
    {
        _factory = new ApiFactory(null, _clock, services =>
        {
            services.RemoveAll<IRealtimePush>();
            services.AddSingleton<IRealtimePush>(_push);
        });
        _factory.CreateSchema();
    }

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task Announcement_ReachesRecipientsWhoCanSeeIt_AndTracksReadState()
    {
        var adminId = await _factory.SeedUserAsync("admin@example.com", Password);
        var staffId = await _factory.SeedUserAsync("staff@example.com", Password, SeedRoles.Staff);
        var admin = await _factory.LoginBrowserAsync("admin@example.com", Password);
        var staff = await _factory.LoginBrowserAsync("staff@example.com", Password);

        var sent = await admin.SendJsonAsync(HttpMethod.Post, "/api/notifications/send", new { title = "系統維護", body = "今晚 10 點維護", linkPath = "/admin", userIds = new[] { adminId, staffId, 999 }, permissionCode = (string?)null });
        Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
        Assert.Equal(2, (await sent.ReadJsonAsync()).GetProperty("deliveredCount").GetInt32());
        Assert.Equal([adminId, staffId], _push.Calls.Single().UserIds.Order());
        Assert.Equal(NotificationsService.CreatedEvent, _push.Calls.Single().EventName);

        Assert.Equal(1, await UnreadAsync(staff));
        var list = await GetJsonAsync(staff, "/api/notifications");
        var item = list.GetProperty("items")[0];
        Assert.Equal("系統維護", item.GetProperty("title").GetString());
        Assert.Equal("/admin", item.GetProperty("linkPath").GetString());
        var id = item.GetProperty("id").GetInt64();

        Assert.Equal(HttpStatusCode.NotFound, (await admin.SendJsonAsync(HttpMethod.Post, $"/api/notifications/{id}/read")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await staff.SendJsonAsync(HttpMethod.Post, $"/api/notifications/{id}/read")).StatusCode);
        Assert.Equal(0, await UnreadAsync(staff));
        Assert.Equal(1, await UnreadAsync(admin));
        Assert.Equal(HttpStatusCode.NoContent, (await admin.SendJsonAsync(HttpMethod.Post, "/api/notifications/read-all")).StatusCode);
        Assert.Equal(0, await UnreadAsync(admin));
        Assert.Equal(1, (await GetJsonAsync(admin, "/api/notifications")).GetProperty("total").GetInt32());
        Assert.Equal(0, (await GetJsonAsync(admin, "/api/notifications?unread=true")).GetProperty("total").GetInt32());
    }

    [Fact]
    public async Task PermissionBoundNotifications_SkipRecipientsWithoutPermission_AndHideAfterRevocation()
    {
        var adminId = await _factory.SeedUserAsync("admin@example.com", Password);
        var staffId = await _factory.SeedUserAsync("staff@example.com", Password, SeedRoles.Staff);
        var admin = await _factory.LoginBrowserAsync("admin@example.com", Password);

        var sent = await admin.SendJsonAsync(HttpMethod.Post, "/api/notifications/send", new { title = "新帳號待審", userIds = new[] { adminId, staffId }, permissionCode = "user.read" });
        Assert.Equal(1, (await sent.ReadJsonAsync()).GetProperty("deliveredCount").GetInt32());
        Assert.Equal([adminId], _push.Calls.Single().UserIds);
        var staff = await _factory.LoginBrowserAsync("staff@example.com", Password);
        Assert.Equal(0, await UnreadAsync(staff));

        // 先給權限讓他收到，再收回權限：通知就不再出現
        var role = await admin.SendJsonAsync(HttpMethod.Post, "/api/roles", new { name = "帳號檢視", description = (string?)null, permissions = _userRead });
        var roleId = (await role.ReadJsonAsync()).GetProperty("id").GetInt64();
        Assert.Equal(HttpStatusCode.OK, (await admin.SendJsonAsync(HttpMethod.Put, $"/api/users/{staffId}/access", new { roleId, dataScope = "own" })).StatusCode);
        await admin.SendJsonAsync(HttpMethod.Post, "/api/notifications/send", new { title = "第二筆", userIds = new[] { staffId }, permissionCode = "user.read" });
        staff = await _factory.LoginBrowserAsync("staff@example.com", Password);
        Assert.Equal(1, await UnreadAsync(staff));

        Assert.Equal(HttpStatusCode.OK, (await admin.SendJsonAsync(HttpMethod.Put, $"/api/roles/{roleId}", new { name = "帳號檢視", description = (string?)null, permissions = Array.Empty<string>() })).StatusCode);
        staff = await _factory.LoginBrowserAsync("staff@example.com", Password);
        Assert.Equal(0, await UnreadAsync(staff));
        Assert.Equal(0, (await GetJsonAsync(staff, "/api/notifications")).GetProperty("total").GetInt32());
    }

    [Fact]
    public async Task Send_RequiresPermissionAndValidInput()
    {
        var adminId = await _factory.SeedUserAsync("admin@example.com", Password);
        await _factory.SeedUserAsync("staff@example.com", Password, SeedRoles.Staff);
        var admin = await _factory.LoginBrowserAsync("admin@example.com", Password);
        var staff = await _factory.LoginBrowserAsync("staff@example.com", Password);

        Assert.Equal(HttpStatusCode.Forbidden, (await staff.SendJsonAsync(HttpMethod.Post, "/api/notifications/send", new { title = "x", userIds = new[] { adminId } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.SendJsonAsync(HttpMethod.Post, "/api/notifications/send", new { title = "x", userIds = new[] { adminId }, permissionCode = "nope.read" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.SendJsonAsync(HttpMethod.Post, "/api/notifications/send", new { title = "x", userIds = new[] { adminId }, linkPath = "//evil.example.com" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.SendJsonAsync(HttpMethod.Post, "/api/notifications/send", new { title = "x", userIds = Array.Empty<long>() })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _factory.CreateRawClient().GetAsync(new Uri("/api/notifications", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
    }

    [Fact]
    public async Task Sender_DeduplicatesAndRejectsUnregisteredResourceTypes()
    {
        var adminId = await _factory.SeedUserAsync("admin@example.com", Password);
        var first = await SendDirectAsync(new NotificationMessage("quote.approved", "報價已核准", DedupeKey: "quote.approved:1"), adminId);
        var second = await SendDirectAsync(new NotificationMessage("quote.approved", "報價已核准", DedupeKey: "quote.approved:1"), adminId);
        var unknown = await SendDirectAsync(new NotificationMessage("quote.approved", "報價已核准", ResourceType: "quote", ResourceId: 1), adminId);
        Assert.Equal([adminId], first);
        Assert.Empty(second);
        Assert.Empty(unknown);
    }

    [Fact]
    public async Task Cleanup_DeletesNotificationsPastTheRetentionPeriod()
    {
        var adminId = await _factory.SeedUserAsync("admin@example.com", Password);
        await SendDirectAsync(new NotificationMessage("announcement", "舊通知"), adminId);
        _clock.Advance(TimeSpan.FromDays(91));
        await SendDirectAsync(new NotificationMessage("announcement", "新通知"), adminId);
        var deleted = await _factory.Services.GetRequiredService<NotificationCleanupService>().RunOnceAsync(TestContext.Current.CancellationToken);
        Assert.Equal(1, deleted);
        var admin = await _factory.LoginBrowserAsync("admin@example.com", Password);
        Assert.Equal("新通知", (await GetJsonAsync(admin, "/api/notifications")).GetProperty("items")[0].GetProperty("title").GetString());
    }

    /// <summary>以 <see cref="INotificationSender"/> 直接產生通知（其他模組的用法）。</summary>
    private async Task<IReadOnlyList<long>> SendDirectAsync(NotificationMessage message, long userId)
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        using var tenant = scope.ServiceProvider.GetRequiredService<ICurrentTenant>().Use(_factory.TenantId);
        return await scope.ServiceProvider.GetRequiredService<INotificationSender>().SendAsync(message, [userId], TestContext.Current.CancellationToken);
    }

    /// <summary>GET 並讀回 JSON，確認成功。</summary>
    private static async Task<System.Text.Json.JsonElement> GetJsonAsync(HttpClient client, string url)
    {
        var response = await client.GetAsync(new Uri(url, UriKind.Relative), TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.ReadJsonAsync();
    }

    /// <summary>查詢未讀數。</summary>
    private static async Task<int> UnreadAsync(HttpClient client) =>
        (await GetJsonAsync(client, "/api/notifications/unread-count")).GetProperty("unreadCount").GetInt32();

    /// <summary>記錄推送內容，取代即時推送。</summary>
    internal sealed class RecordingPush : IRealtimePush
    {
        /// <summary>收到的推送。</summary>
        public List<(IReadOnlyCollection<long> UserIds, string EventName)> Calls { get; } = [];

        /// <inheritdoc />
        public Task ToUsersAsync(IReadOnlyCollection<long> userIds, string eventName, object payload, CancellationToken cancellationToken)
        {
            Calls.Add(([.. userIds], eventName));
            return Task.CompletedTask;
        }

        /// <inheritdoc />
        public Task ToTenantAsync(long? tenantId, string eventName, object payload, CancellationToken cancellationToken) => Task.CompletedTask;
    }
}

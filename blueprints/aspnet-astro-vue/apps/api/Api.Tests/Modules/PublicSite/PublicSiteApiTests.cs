using System.Net;
using Microsoft.Extensions.DependencyInjection;
using {{projectName.pascal}}.Api.Modules.Access;
using {{projectName.pascal}}.Api.Modules.PublicSite;

namespace {{projectName.pascal}}.Api.Tests.Modules.PublicSite;

/// <summary>
/// 驗證公開網站的最新消息：未登入只看得到已發布、時間已到的消息與公開欄位；後台管理端點必須登入且有權限。
/// </summary>
public sealed class PublicSiteApiTests : IDisposable
{
    private const string Password = "correct horse battery";

    private readonly TestClock _clock = new();
    private readonly ApiFactory _factory;

    public PublicSiteApiTests()
    {
        // 啟用多組織時，公開網站顯示測試租戶的內容（租戶在第一位帳號建立時才產生，設定在第一次使用時才讀取）
        _factory = new ApiFactory(null, _clock, services => services.PostConfigure<PublicSiteSettings>(settings => settings.TenantId = _factory?.TenantId));
        _factory.CreateSchema();
    }

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task PublicNews_ShowsOnlyPublishedPostsToAnonymousVisitors()
    {
        await _factory.SeedUserAsync("admin@example.com", Password);
        var admin = await _factory.LoginBrowserAsync("admin@example.com", Password);
        var published = await CreateAsync(admin, "已發布", isPublished: true, publishedAt: null);
        var draft = await CreateAsync(admin, "草稿", isPublished: false, publishedAt: null);
        var scheduled = await CreateAsync(admin, "排程", isPublished: true, publishedAt: _clock.GetUtcNow().UtcDateTime.AddDays(1));

        var visitor = _factory.CreateRawClient();
        var list = await (await visitor.GetAsync(new Uri("/api/public/news", UriKind.Relative), TestContext.Current.CancellationToken)).ReadJsonAsync();
        Assert.Equal(1, list.GetProperty("total").GetInt32());
        var item = list.GetProperty("items")[0];
        Assert.Equal("已發布", item.GetProperty("title").GetString());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, item.GetProperty("body").ValueKind);
        Assert.False(item.TryGetProperty("createdBy", out _));

        Assert.Equal(HttpStatusCode.OK, (await visitor.GetAsync(new Uri($"/api/public/news/{published}", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync(new Uri($"/api/public/news/{draft}", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync(new Uri($"/api/public/news/{scheduled}", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);

        _clock.Advance(TimeSpan.FromDays(2));
        Assert.Equal(HttpStatusCode.OK, (await visitor.GetAsync(new Uri($"/api/public/news/{scheduled}", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
    }

    [Fact]
    public async Task PublicNews_IsEmptyWhenMultiTenantHasNoConfiguredSite()
    {
        using var factory = new ApiFactory(null, _clock);
        factory.CreateSchema();
        await factory.SeedUserAsync("admin@example.com", Password);
        var admin = await factory.LoginBrowserAsync("admin@example.com", Password);
        await CreateAsync(admin, "已發布", isPublished: true, publishedAt: null);
        var list = await (await factory.CreateRawClient().GetAsync(new Uri("/api/public/news", UriKind.Relative), TestContext.Current.CancellationToken)).ReadJsonAsync();
        // 沒有啟用多組織時直接顯示；啟用多組織但沒有指定租戶時，不把任何租戶的內容公開
        Assert.Equal(factory.TenantId is null ? 1 : 0, list.GetProperty("total").GetInt32());
    }

    [Fact]
    public async Task AdminEndpoints_RequireLoginAndPermission_AndDeleteHidesThePost()
    {
        await _factory.SeedUserAsync("admin@example.com", Password);
        await _factory.SeedUserAsync("staff@example.com", Password, SeedRoles.Staff);
        var admin = await _factory.LoginBrowserAsync("admin@example.com", Password);
        var staff = await _factory.LoginBrowserAsync("staff@example.com", Password);
        var visitor = _factory.CreateRawClient();

        Assert.Equal(HttpStatusCode.Unauthorized, (await visitor.GetAsync(new Uri("/api/news-posts", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await visitor.SendJsonAsync(HttpMethod.Post, "/api/news-posts", new { title = "x", body = "y", isPublished = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync(new Uri("/api/news-posts", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.SendJsonAsync(HttpMethod.Post, "/api/news-posts", new { title = "", body = "y", isPublished = true })).StatusCode);

        var created = await admin.SendJsonAsync(HttpMethod.Post, "/api/news-posts", new { title = "開幕", summary = "摘要", body = "內文", isPublished = true });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var post = await created.ReadJsonAsync();
        var id = post.GetProperty("id").GetInt64();
        var publicId = post.GetProperty("publicId").GetString();

        var updated = await admin.SendJsonAsync(HttpMethod.Put, $"/api/news-posts/{id}", new { title = "盛大開幕", summary = (string?)null, body = "內文", isPublished = true });
        Assert.Equal("盛大開幕", (await updated.ReadJsonAsync()).GetProperty("title").GetString());
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync(new Uri($"/api/news-posts/{id}", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync(new Uri($"/api/public/news/{publicId}", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.DeleteAsync(new Uri($"/api/news-posts/{id}", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
    }

    /// <summary>新增一則消息，回傳公開識別碼。</summary>
    private static async Task<string> CreateAsync(HttpClient admin, string title, bool isPublished, DateTime? publishedAt)
    {
        var response = await admin.SendJsonAsync(HttpMethod.Post, "/api/news-posts", new { title, summary = (string?)null, body = "內文", isPublished, publishedAt });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.ReadJsonAsync()).GetProperty("publicId").GetString()!;
    }
}

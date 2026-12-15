using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;
using {{projectName.pascal}}.Api.Modules.Access;
using {{projectName.pascal}}.Api.Modules.Accounts;

namespace {{projectName.pascal}}.Api.Tests;

/// <summary>
/// 在記憶體內啟動完整的 API（真的路由、驗證、授權與租戶過濾），資料庫換成 SQLite 記憶體資料庫。
/// 每個工廠有自己的資料庫，不同測試類別之間互不影響。
/// </summary>
internal sealed class ApiFactory(IReadOnlyDictionary<string, string?>? settings = null, TimeProvider? timeProvider = null, Action<IServiceCollection>? configureServices = null) : WebApplicationFactory<Program>
{
    /// <summary>測試用的 access token 簽章金鑰（長度符合規定，只在測試使用）。</summary>
    public const string AccessTokenKey = "test-only-signing-key-0123456789-abcdef-0123456789";

    private readonly SqliteConnection _connection = new("DataSource=:memory:");

    /// <summary>啟用多組織時，測試帳號共用的租戶；沒有多組織時為 null。</summary>
    private long? _tenantId;

    /// <summary>測試帳號所在的租戶；沒有啟用多組織、或還沒建立帳號時為 null。</summary>
    public long? TenantId => _tenantId;

    /// <summary>
    /// 建立資料表；必須在第一次使用 API 前呼叫。
    /// </summary>
    public void CreateSchema()
    {
        using var scope = Services.CreateScope();
        scope.ServiceProvider.GetRequiredService<AppDbContext>().Database.EnsureCreated();
    }

    /// <summary>
    /// 建立一個帶 Cookie 的用戶端，登入狀態由它自己保存，模擬一個獨立的瀏覽器。
    /// </summary>
    /// <returns>用戶端。</returns>
    public HttpClient CreateBrowser() => CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true, AllowAutoRedirect = false });

    /// <summary>
    /// 直接用帳號 Service 建立一個帳號，不經過 API，用來準備測試資料。啟用多組織時帳號建在同一個測試租戶裡，
    /// 讓不分能力組合的測試都能在「一個租戶內」執行。
    /// </summary>
    /// <param name="email">電子郵件。</param>
    /// <param name="password">密碼。</param>
    /// <param name="seedRole">預設角色代號（<see cref="SeedRoles"/>），預設為系統管理員；系統管理員的資料範圍為整個租戶，其他為 own。</param>
    /// <returns>新帳號的識別碼。</returns>
    public async Task<long> SeedUserAsync(string email, string password, string seedRole = SeedRoles.Admin)
    {
        await using var scope = Services.CreateAsyncScope();
        var provider = scope.ServiceProvider;
        if (provider.GetService<ITenantProvisioner>() is { } tenants)
        {
            _tenantId ??= await tenants.CreateTenantAsync("測試租戶", TestContext.Current.CancellationToken);
        }

        using var tenant = provider.GetRequiredService<ICurrentTenant>().Use(_tenantId);
        var roles = await provider.GetRequiredService<RoleSeeder>().EnsureAsync(TestContext.Current.CancellationToken);
        var scopeValue = seedRole == SeedRoles.Admin ? DataScope.Tenant : DataScope.Own;
        var result = await provider.GetRequiredService<AccountsService>()
            .CreateUserAsync(new CreateUserRequest(email, "測試帳號", password, roles[seedRole], scopeValue), null, TestContext.Current.CancellationToken);
        Assert.Equal(CreateUserOutcome.Created, result.Outcome);
        return result.User!.Id;
    }

    /// <summary>
    /// 建立不自動處理 Cookie 的用戶端，由測試自己決定帶哪個 refresh token，用來測重複使用與跨站情境。
    /// </summary>
    /// <returns>用戶端。</returns>
    public HttpClient CreateRawClient() => CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, AllowAutoRedirect = false });

    /// <summary>
    /// 用新的瀏覽器登入，之後的請求自動帶 refresh token 的 Cookie 與 access token 的 Authorization 標頭。
    /// </summary>
    /// <param name="email">電子郵件。</param>
    /// <param name="password">密碼。</param>
    /// <returns>已登入的瀏覽器；登入失敗時斷言失敗。</returns>
    public async Task<HttpClient> LoginBrowserAsync(string email, string password)
    {
        var browser = CreateBrowser();
        var response = await browser.SendJsonAsync(HttpMethod.Post, "/api/auth/login", new { email, password });
        Assert.Equal(System.Net.HttpStatusCode.OK, response.StatusCode);
        var token = (await response.ReadJsonAsync()).GetProperty("accessToken").GetString()!;
        browser.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
        return browser;
    }

    /// <inheritdoc />
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        _connection.Open();
        // 啟動時只檢查連線字串存在，不會真的連線；下面再把資料庫換成 SQLite
        builder.UseSetting("ConnectionStrings:Default", "Server=unused;Database=unused");
        builder.UseSetting("Database:ServerVersion", "11.4.0");
        builder.UseSetting("Auth:AccessTokenKey", AccessTokenKey);
        // 測試會大量登入，預設把限流放寬；要測限流的測試自己傳較小的值
        builder.UseSetting("Auth:LoginPermitLimit", "1000");
        builder.UseSetting("Auth:RefreshPermitLimit", "1000");
        foreach (var (key, value) in settings ?? new Dictionary<string, string?>())
        {
            builder.UseSetting(key, value);
        }

        builder.ConfigureTestServices(services =>
        {
            if (timeProvider is not null)
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton(timeProvider);
            }

            services.RemoveAll<DbContextOptions<AppDbContext>>();
            services.RemoveAll<IDbContextOptionsConfiguration<AppDbContext>>();
            services.AddDbContext<AppDbContext>((provider, options) => options.UseSqlite(_connection).AddInterceptors(provider.GetServices<IInterceptor>()));
            // 個別測試替換服務（例如把即時推送換成記錄器）
            configureServices?.Invoke(services);
        });
    }

    /// <inheritdoc />
    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing)
        {
            _connection.Dispose();
        }
    }
}

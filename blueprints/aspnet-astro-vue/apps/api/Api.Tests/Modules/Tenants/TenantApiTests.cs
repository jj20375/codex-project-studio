using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;
using {{projectName.pascal}}.Api.Modules.Accounts;
using {{projectName.pascal}}.Api.Modules.Tenants;

namespace {{projectName.pascal}}.Api.Tests.Modules.Tenants;

/// <summary>
/// 驗證多組織：平台管理員只能管理租戶、租戶之間的資料互不可見、租戶停用後無法登入、權限上限生效、寫入時不能沒有租戶。
/// </summary>
public sealed class TenantApiTests : IDisposable
{
    private const string Password = "correct horse battery";
    private const string PlatformEmail = "platform@example.com";

    private readonly ApiFactory _factory = new();

    public TenantApiTests() => _factory.CreateSchema();

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task Tenants_AreIsolatedAndPlatformAdminOnlyManagesTenants()
    {
        var platform = await PlatformAsync();
        var me = await (await platform.SendJsonAsync(HttpMethod.Get, "/api/auth/me")).ReadJsonAsync();
        Assert.True(me.GetProperty("isPlatform").GetBoolean());
        Assert.Equal(HttpStatusCode.Forbidden, (await platform.SendJsonAsync(HttpMethod.Get, "/api/users")).StatusCode);

        await CreateTenantAsync(platform, "甲公司", "a@example.com");
        await CreateTenantAsync(platform, "乙公司", "b@example.com");
        var a = await _factory.LoginBrowserAsync("a@example.com", Password);
        var b = await _factory.LoginBrowserAsync("b@example.com", Password);

        var usersOfA = (await (await a.SendJsonAsync(HttpMethod.Get, "/api/users")).ReadJsonAsync()).GetProperty("items").EnumerateArray().Select(user => user.GetProperty("email").GetString()).ToList();
        Assert.Equal(["a@example.com"], usersOfA);
        var bId = (await (await b.SendJsonAsync(HttpMethod.Get, "/api/auth/me")).ReadJsonAsync()).GetProperty("id").GetInt64();
        Assert.Equal(HttpStatusCode.NotFound, (await a.SendJsonAsync(HttpMethod.Get, $"/api/users/{bId}/access")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await a.SendJsonAsync(HttpMethod.Get, "/api/tenants")).StatusCode);
        // 兩個租戶都有同名的預設角色：角色名稱是租戶內唯一
        Assert.Equal(2, (await (await b.SendJsonAsync(HttpMethod.Get, "/api/roles")).ReadJsonAsync()).GetArrayLength());

        var tenants = (await (await platform.SendJsonAsync(HttpMethod.Get, "/api/tenants")).ReadJsonAsync()).EnumerateArray().ToList();
        Assert.Equal(["甲公司", "乙公司"], tenants.Select(tenant => tenant.GetProperty("name").GetString()));
        Assert.All(tenants, tenant => Assert.Equal(1, tenant.GetProperty("userCount").GetInt32()));
    }

    [Fact]
    public async Task DeactivatedTenant_CannotLoginAndExistingSessionsFail_AndCeilingLimitsPermissions()
    {
        var platform = await PlatformAsync();
        var tenantA = await CreateTenantAsync(platform, "甲公司", "a@example.com");
        var tenantB = await CreateTenantAsync(platform, "乙公司", "b@example.com");
        var b = await _factory.LoginBrowserAsync("b@example.com", Password);

        var update = await platform.SendJsonAsync(HttpMethod.Put, $"/api/tenants/{tenantB}", new { name = "乙公司", isActive = false, permissionCeiling = (string[]?)null });
        Assert.Equal(HttpStatusCode.OK, update.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await b.SendJsonAsync(HttpMethod.Get, "/api/auth/me")).StatusCode);
        var login = await _factory.CreateBrowser().SendJsonAsync(HttpMethod.Post, "/api/auth/login", new { email = "b@example.com", password = Password });
        Assert.Equal(HttpStatusCode.Unauthorized, login.StatusCode);

        await platform.SendJsonAsync(HttpMethod.Put, $"/api/tenants/{tenantA}", new { name = "甲公司", isActive = true, permissionCeiling = new[] { Permissions.UserRead } });
        var a = await _factory.LoginBrowserAsync("a@example.com", Password);
        var permissions = (await (await a.SendJsonAsync(HttpMethod.Get, "/api/auth/me")).ReadJsonAsync()).GetProperty("permissions").EnumerateArray().Select(code => code.GetString());
        Assert.Equal([Permissions.UserRead], permissions);
        Assert.Equal(HttpStatusCode.Forbidden, (await a.SendJsonAsync(HttpMethod.Get, "/api/roles")).StatusCode);
    }

    [Fact]
    public async Task CreateTenant_DuplicateAdminEmailLeavesNothingBehind()
    {
        var platform = await PlatformAsync();

        var duplicate = await platform.SendJsonAsync(HttpMethod.Post, "/api/tenants", new { name = "丙公司", adminEmail = PlatformEmail, adminDisplayName = "丙", adminPassword = Password });

        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
        Assert.Empty((await (await platform.SendJsonAsync(HttpMethod.Get, "/api/tenants")).ReadJsonAsync()).EnumerateArray());
    }

    [Fact]
    public async Task Writes_RequireATenantForTenantDataAndCannotMoveRowsBetweenTenants()
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.Roles.Add(new Api.Modules.Access.Data.RoleEntity { Name = "沒有租戶", CreatedAt = DateTime.UtcNow });
        await Assert.ThrowsAsync<InvalidOperationException>(() => db.SaveChangesAsync(TestContext.Current.CancellationToken));
        db.ChangeTracker.Clear();

        var tenants = scope.ServiceProvider.GetRequiredService<ITenantProvisioner>();
        var first = await tenants.CreateTenantAsync("甲公司", TestContext.Current.CancellationToken);
        var second = await tenants.CreateTenantAsync("乙公司", TestContext.Current.CancellationToken);
        var current = scope.ServiceProvider.GetRequiredService<ICurrentTenant>();
        using (current.Use(first))
        {
            var role = await db.Roles.FirstAsync(TestContext.Current.CancellationToken);
            db.Entry(role).Property("TenantId").CurrentValue = second;
            await Assert.ThrowsAsync<InvalidOperationException>(() => db.SaveChangesAsync(TestContext.Current.CancellationToken));
        }
    }

    /// <summary>建立平台管理員（與建立管理員指令相同：不屬於任何租戶、沒有角色）並登入。</summary>
    private async Task<HttpClient> PlatformAsync()
    {
        await using (var scope = _factory.Services.CreateAsyncScope())
        {
            var result = await scope.ServiceProvider.GetRequiredService<AccountsService>()
                .CreateUserAsync(new CreateUserRequest(PlatformEmail, "平台管理員", Password), null, TestContext.Current.CancellationToken);
            Assert.Equal(CreateUserOutcome.Created, result.Outcome);
        }

        return await _factory.LoginBrowserAsync(PlatformEmail, Password);
    }

    /// <summary>以平台管理員建立租戶與它的管理員，回傳租戶識別碼。</summary>
    private static async Task<long> CreateTenantAsync(HttpClient platform, string name, string adminEmail)
    {
        var response = await platform.SendJsonAsync(HttpMethod.Post, "/api/tenants", new { name, adminEmail, adminDisplayName = $"{name}管理員", adminPassword = Password });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.ReadJsonAsync()).GetProperty("id").GetInt64();
    }
}

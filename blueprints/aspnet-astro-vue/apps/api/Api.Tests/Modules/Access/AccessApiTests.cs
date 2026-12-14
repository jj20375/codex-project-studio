using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;
using {{projectName.pascal}}.Api.Modules.Access;

namespace {{projectName.pascal}}.Api.Tests.Modules.Access;

/// <summary>
/// 以真的 API 驗證權限規則：未授權預設拒絕、個人禁止優先、臨時授權到期失效、委派不能超出自己、異動寫稽核紀錄。
/// 每個測試有自己的資料庫。
/// </summary>
public sealed class AccessApiTests : IDisposable
{
    private const string Password = "correct horse battery";
    private const string AdminEmail = "admin@example.com";
    private const string StaffEmail = "staff@example.com";

    private readonly TestClock _clock = new();
    private readonly ApiFactory _factory;

    public AccessApiTests()
    {
        _factory = new ApiFactory(timeProvider: _clock);
        _factory.CreateSchema();
    }

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task Roles_StaffWithoutPermissionIsRejectedAndAdminSeesLockedSeedRoles()
    {
        await _factory.SeedUserAsync(AdminEmail, Password);
        await _factory.SeedUserAsync(StaffEmail, Password, SeedRoles.Staff);
        var admin = await _factory.LoginBrowserAsync(AdminEmail, Password);
        var staff = await _factory.LoginBrowserAsync(StaffEmail, Password);

        Assert.Equal(HttpStatusCode.Forbidden, (await staff.SendJsonAsync(HttpMethod.Get, "/api/roles")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.SendJsonAsync(HttpMethod.Get, "/api/users")).StatusCode);
        var roles = (await (await admin.SendJsonAsync(HttpMethod.Get, "/api/roles")).ReadJsonAsync()).EnumerateArray().ToList();
        var adminRole = roles.Single(role => role.GetProperty("seedKey").GetString() == SeedRoles.Admin);
        Assert.True(adminRole.GetProperty("isLocked").GetBoolean());
        Assert.Equal(PermissionCatalog.TenantPermissions.Count(), adminRole.GetProperty("permissions").GetArrayLength());
        var update = await admin.SendJsonAsync(HttpMethod.Put, $"/api/roles/{adminRole.GetProperty("id").GetInt64()}", new { name = "改名", description = (string?)null, permissions = Array.Empty<string>() });
        Assert.Equal(HttpStatusCode.BadRequest, update.StatusCode);
    }

    [Fact]
    public async Task Grants_DenyWinsAndTemporaryGrantExpires()
    {
        await _factory.SeedUserAsync(AdminEmail, Password);
        var staffId = await _factory.SeedUserAsync(StaffEmail, Password, SeedRoles.Staff);
        var admin = await _factory.LoginBrowserAsync(AdminEmail, Password);

        var grant = await AddGrantAsync(admin, staffId, Permissions.AuditLogRead, "grant", _clock.GetUtcNow().AddHours(1));
        Assert.Equal(HttpStatusCode.OK, grant.StatusCode);
        Assert.Contains(Permissions.AuditLogRead, Effective(await grant.ReadJsonAsync()));
        Assert.Equal(HttpStatusCode.OK, (await (await StaffAsync()).SendJsonAsync(HttpMethod.Get, "/api/audit-logs")).StatusCode);

        var deny = await (await AddGrantAsync(admin, staffId, Permissions.AuditLogRead, "deny", null)).ReadJsonAsync();
        Assert.DoesNotContain(Permissions.AuditLogRead, Effective(deny));
        Assert.Equal(HttpStatusCode.Forbidden, (await (await StaffAsync()).SendJsonAsync(HttpMethod.Get, "/api/audit-logs")).StatusCode);

        var denyId = deny.GetProperty("grants").EnumerateArray().First(row => row.GetProperty("effect").GetString() == "deny").GetProperty("id").GetInt64();
        var revoked = await admin.SendJsonAsync(HttpMethod.Delete, $"/api/users/{staffId}/grants/{denyId}");
        Assert.Contains(Permissions.AuditLogRead, Effective(await revoked.ReadJsonAsync()));

        _clock.Advance(TimeSpan.FromHours(2));
        var staff = await StaffAsync();
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.SendJsonAsync(HttpMethod.Get, "/api/audit-logs")).StatusCode);
        var me = await (await staff.SendJsonAsync(HttpMethod.Get, "/api/auth/me")).ReadJsonAsync();
        Assert.Empty(me.GetProperty("permissions").EnumerateArray());
    }

    [Fact]
    public async Task Delegation_CannotGrantMoreThanYouHaveOrTouchYourselfOrStrongerAccounts()
    {
        var adminId = await _factory.SeedUserAsync(AdminEmail, Password);
        var staffId = await _factory.SeedUserAsync(StaffEmail, Password, SeedRoles.Staff);
        var admin = await _factory.LoginBrowserAsync(AdminEmail, Password);
        var helperRole = await CreateRoleAsync(admin, "帳號助理", Permissions.UserRead, Permissions.UserCreate, Permissions.UserUpdate, Permissions.UserAccessUpdate, Permissions.RoleRead);
        var created = await admin.SendJsonAsync(HttpMethod.Post, "/api/users", new { email = "helper@example.com", displayName = "助理", password = Password, roleId = helperRole, dataScope = "own" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var helperId = (await created.ReadJsonAsync()).GetProperty("id").GetInt64();
        var helper = await _factory.LoginBrowserAsync("helper@example.com", Password);
        var roles = (await (await helper.SendJsonAsync(HttpMethod.Get, "/api/roles")).ReadJsonAsync()).EnumerateArray().ToList();
        var adminRole = roles.Single(role => role.GetProperty("seedKey").GetString() == SeedRoles.Admin).GetProperty("id").GetInt64();

        await AssertForbiddenAsync(helper.SendJsonAsync(HttpMethod.Post, "/api/roles", new { name = "x", description = (string?)null, permissions = Array.Empty<string>() }));
        await AssertForbiddenAsync(helper.SendJsonAsync(HttpMethod.Post, "/api/users", new { email = "a@example.com", displayName = "a", password = Password, roleId = adminRole, dataScope = "own" }));
        await AssertForbiddenAsync(helper.SendJsonAsync(HttpMethod.Post, "/api/users", new { email = "b@example.com", displayName = "b", password = Password, roleId = helperRole, dataScope = "tenant" }));
        await AssertForbiddenAsync(AddGrantAsync(helper, staffId, Permissions.AuditLogRead, "grant", null));
        await AssertForbiddenAsync(AddGrantAsync(helper, helperId, Permissions.RoleRead, "grant", null));
        await AssertForbiddenAsync(helper.SendJsonAsync(HttpMethod.Put, $"/api/users/{helperId}/access", new { roleId = adminRole, dataScope = "own" }));
        await AssertForbiddenAsync(helper.SendJsonAsync(HttpMethod.Put, $"/api/users/{adminId}/active", new { isActive = false }));
        await AssertForbiddenAsync(helper.SendJsonAsync(HttpMethod.Put, $"/api/users/{staffId}/access", new { roleId = adminRole, dataScope = "own" }));

        var allowed = await AddGrantAsync(helper, staffId, Permissions.UserRead, "grant", null);
        Assert.Equal(HttpStatusCode.OK, allowed.StatusCode);
        Assert.Equal([Permissions.UserRead], Effective(await allowed.ReadJsonAsync()));
    }

    [Fact]
    public async Task RoleChanges_TakeEffectImmediatelyAndAreAudited()
    {
        await _factory.SeedUserAsync(AdminEmail, Password);
        var staffId = await _factory.SeedUserAsync(StaffEmail, Password, SeedRoles.Staff);
        var admin = await _factory.LoginBrowserAsync(AdminEmail, Password);
        var reader = await CreateRoleAsync(admin, "稽核人員", Permissions.AuditLogRead);
        var assign = await admin.SendJsonAsync(HttpMethod.Put, $"/api/users/{staffId}/access", new { roleId = reader, dataScope = "own" });
        Assert.Equal(HttpStatusCode.OK, assign.StatusCode);
        var staff = await StaffAsync();
        Assert.Equal(HttpStatusCode.OK, (await staff.SendJsonAsync(HttpMethod.Get, "/api/audit-logs")).StatusCode);

        var update = await admin.SendJsonAsync(HttpMethod.Put, $"/api/roles/{reader}", new { name = "稽核人員", description = (string?)null, permissions = Array.Empty<string>() });
        Assert.Equal(HttpStatusCode.OK, update.StatusCode);
        // 角色權限改了，舊的 access token 立即失效，換發後拿到新權限
        Assert.Equal(HttpStatusCode.Unauthorized, (await staff.SendJsonAsync(HttpMethod.Get, "/api/auth/me")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await (await StaffAsync()).SendJsonAsync(HttpMethod.Get, "/api/audit-logs")).StatusCode);

        Assert.Equal(HttpStatusCode.Conflict, (await admin.SendJsonAsync(HttpMethod.Delete, $"/api/roles/{reader}")).StatusCode);
        var actions = (await (await admin.SendJsonAsync(HttpMethod.Get, "/api/audit-logs")).ReadJsonAsync()).GetProperty("items").EnumerateArray().Select(row => row.GetProperty("action").GetString()).ToList();
        Assert.Equal(["role.update", "user_access.update", "role.create"], actions.Take(3));
    }

    [Fact]
    public async Task RoleSeeder_IsRepeatableAndKeepsPermissionsAdminsChanged()
    {
        await _factory.SeedUserAsync(AdminEmail, Password);
        var admin = await _factory.LoginBrowserAsync(AdminEmail, Password);
        var staffRole = (await (await admin.SendJsonAsync(HttpMethod.Get, "/api/roles")).ReadJsonAsync()).EnumerateArray()
            .Single(role => role.GetProperty("seedKey").GetString() == SeedRoles.Staff).GetProperty("id").GetInt64();
        await admin.SendJsonAsync(HttpMethod.Put, $"/api/roles/{staffRole}", new { name = "門市人員", description = (string?)null, permissions = new[] { Permissions.UserRead } });

        await using var scope = _factory.Services.CreateAsyncScope();
        using var tenant = scope.ServiceProvider.GetRequiredService<ICurrentTenant>().Use(_factory.TenantId);
        var ids = await scope.ServiceProvider.GetRequiredService<RoleSeeder>().EnsureAsync(TestContext.Current.CancellationToken);

        Assert.Equal(staffRole, ids[SeedRoles.Staff]);
        var role = (await (await admin.SendJsonAsync(HttpMethod.Get, "/api/roles")).ReadJsonAsync()).EnumerateArray().Single(row => row.GetProperty("id").GetInt64() == staffRole);
        Assert.Equal("門市人員", role.GetProperty("name").GetString());
        Assert.Equal([Permissions.UserRead], role.GetProperty("permissions").EnumerateArray().Select(code => code.GetString()));
    }

    /// <summary>重新登入一般員工，取得反映最新權限的 token。</summary>
    private Task<HttpClient> StaffAsync() => _factory.LoginBrowserAsync(StaffEmail, Password);

    /// <summary>新增角色並回傳識別碼。</summary>
    private static async Task<long> CreateRoleAsync(HttpClient client, string name, params string[] permissions)
    {
        var response = await client.SendJsonAsync(HttpMethod.Post, "/api/roles", new { name, description = (string?)null, permissions });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.ReadJsonAsync()).GetProperty("id").GetInt64();
    }

    /// <summary>新增個人加權或禁止。</summary>
    private static Task<HttpResponseMessage> AddGrantAsync(HttpClient client, long userId, string permission, string effect, DateTimeOffset? expiresAt) =>
        client.SendJsonAsync(HttpMethod.Post, $"/api/users/{userId}/grants", new { permissionCode = permission, effect, reason = "測試", expiresAt = expiresAt?.UtcDateTime });

    /// <summary>取出有效權限。</summary>
    private static List<string?> Effective(JsonElement access) => [.. access.GetProperty("effectivePermissions").EnumerateArray().Select(code => code.GetString())];

    /// <summary>確認回應為 403。</summary>
    private static async Task AssertForbiddenAsync(Task<HttpResponseMessage> request) => Assert.Equal(HttpStatusCode.Forbidden, (await request).StatusCode);
}

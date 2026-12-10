using System.Net;
using Microsoft.Extensions.DependencyInjection;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;
using {{projectName.pascal}}.Api.Modules.Access;

namespace {{projectName.pascal}}.Api.Tests.Modules.Departments;

/// <summary>
/// 驗證部門樹：同層名稱不重複、不能形成循環、部門資料範圍展開到下層、指派部門受操作者資料範圍限制。
/// </summary>
public sealed class DepartmentApiTests : IDisposable
{
    private const string Password = "correct horse battery";

    private readonly ApiFactory _factory = new();

    public DepartmentApiTests() => _factory.CreateSchema();

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task Tree_RejectsDuplicateSiblingsAndCycles()
    {
        var admin = await AdminAsync();
        var north = await CreateAsync(admin, null, "region", "北區");
        var store = await CreateAsync(admin, north, "store", "台北店");
        await CreateAsync(admin, null, "region", "台北店");

        var duplicate = await admin.SendJsonAsync(HttpMethod.Post, "/api/departments", new { parentId = north, type = "store", name = "台北店" });
        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
        var cycle = await admin.SendJsonAsync(HttpMethod.Put, $"/api/departments/{north}", new { parentId = store, type = "region", name = "北區", isActive = true });
        Assert.Equal(HttpStatusCode.BadRequest, cycle.StatusCode);
        var self = await admin.SendJsonAsync(HttpMethod.Put, $"/api/departments/{north}", new { parentId = north, type = "region", name = "北區", isActive = true });
        Assert.Equal(HttpStatusCode.BadRequest, self.StatusCode);
    }

    [Theory]
    [InlineData("own", DataScope.Own, 0)]
    [InlineData("department", DataScope.Department, 1)]
    [InlineData("department_tree", DataScope.DepartmentTree, 2)]
    [InlineData("tenant", DataScope.Tenant, 0)]
    public async Task DataScope_ExpandsToTheDepartmentSubtree(string scope, DataScope expected, int departments)
    {
        var admin = await AdminAsync();
        var staffId = await _factory.SeedUserAsync("staff@example.com", Password, SeedRoles.Staff);
        var north = await CreateAsync(admin, null, "region", "北區");
        var store = await CreateAsync(admin, north, "store", "台北店");
        await CreateAsync(admin, null, "region", "南區");
        Assert.Equal(HttpStatusCode.NoContent, (await admin.SendJsonAsync(HttpMethod.Put, $"/api/users/{staffId}/department", new { departmentId = north })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.SendJsonAsync(HttpMethod.Put, $"/api/users/{staffId}/access", new { roleId = (long?)null, dataScope = scope })).StatusCode);

        var resolved = await ResolveAsync(staffId);

        Assert.Equal(expected, resolved.Scope);
        Assert.Equal(departments, resolved.DepartmentIds.Count);
        if (departments == 2)
        {
            Assert.Equal([north, store], resolved.DepartmentIds.Order());
        }
    }

    [Fact]
    public async Task AssignDepartment_IsLimitedToTheActorsOwnScope()
    {
        var admin = await AdminAsync();
        var north = await CreateAsync(admin, null, "region", "北區");
        var south = await CreateAsync(admin, null, "region", "南區");
        var role = await admin.SendJsonAsync(HttpMethod.Post, "/api/roles", new { name = "區經理", description = (string?)null, permissions = new[] { Permissions.UserRead, Permissions.UserCreate, Permissions.UserAccessUpdate } });
        var managerRole = (await role.ReadJsonAsync()).GetProperty("id").GetInt64();
        var manager = await admin.SendJsonAsync(HttpMethod.Post, "/api/users", new { email = "manager@example.com", displayName = "經理", password = Password, roleId = managerRole, dataScope = "department_tree" });
        var managerId = (await manager.ReadJsonAsync()).GetProperty("id").GetInt64();
        await admin.SendJsonAsync(HttpMethod.Put, $"/api/users/{managerId}/department", new { departmentId = north });
        var staffId = await _factory.SeedUserAsync("staff@example.com", Password, SeedRoles.Staff);
        var client = await _factory.LoginBrowserAsync("manager@example.com", Password);

        Assert.Equal(HttpStatusCode.NoContent, (await client.SendJsonAsync(HttpMethod.Put, $"/api/users/{staffId}/department", new { departmentId = north })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.SendJsonAsync(HttpMethod.Put, $"/api/users/{staffId}/department", new { departmentId = south })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.SendJsonAsync(HttpMethod.Put, $"/api/users/{managerId}/department", new { departmentId = south })).StatusCode);
    }

    /// <summary>建立系統管理員並登入。</summary>
    private async Task<HttpClient> AdminAsync()
    {
        await _factory.SeedUserAsync("admin@example.com", Password);
        return await _factory.LoginBrowserAsync("admin@example.com", Password);
    }

    /// <summary>以服務直接計算帳號的資料範圍（與業務查詢使用同一個結果）。</summary>
    private async Task<AccessScope> ResolveAsync(long userId)
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        using var tenant = scope.ServiceProvider.GetRequiredService<ICurrentTenant>().Use(_factory.TenantId);
        return await scope.ServiceProvider.GetRequiredService<IAccessScopeResolver>().ResolveAsync(userId, TestContext.Current.CancellationToken);
    }

    /// <summary>新增部門並回傳識別碼。</summary>
    private static async Task<long> CreateAsync(HttpClient client, long? parentId, string type, string name)
    {
        var response = await client.SendJsonAsync(HttpMethod.Post, "/api/departments", new { parentId, type, name });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.ReadJsonAsync()).GetProperty("id").GetInt64();
    }
}

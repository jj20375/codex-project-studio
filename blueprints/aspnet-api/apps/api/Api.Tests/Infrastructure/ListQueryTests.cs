using System.Net;
using System.Text.Json;
using {{projectName.pascal}}.Api.Tests.Modules.Accounts;

namespace {{projectName.pascal}}.Api.Tests.Infrastructure;

/// <summary>
/// 驗證列表查詢的統一格式：keyword、page、pageSize、sort、desc 由後端處理，回傳 { total, page, pageSize, items }；
/// 每頁筆數超過上限回 400（errorCode 為 request.invalid）。
/// </summary>
public sealed class ListQueryTests(AuthApiFixture fixture) : IClassFixture<AuthApiFixture>
{
    [Fact]
    public async Task Users_PageWithTotal()
    {
        var page = await ListAsync("/api/users?page=1&pageSize=2");

        Assert.Equal(3, page.GetProperty("total").GetInt32());
        Assert.Equal(1, page.GetProperty("page").GetInt32());
        Assert.Equal(2, page.GetProperty("pageSize").GetInt32());
        Assert.Equal(2, page.GetProperty("items").GetArrayLength());

        var second = await ListAsync("/api/users?page=2&pageSize=2");
        Assert.Equal(1, second.GetProperty("items").GetArrayLength());
    }

    [Fact]
    public async Task Users_SearchAndSortInTheDatabase()
    {
        var found = await ListAsync("/api/users?keyword=victim");
        Assert.Equal(1, found.GetProperty("total").GetInt32());
        Assert.Equal(AuthApiFixture.VictimEmail, Emails(found).Single());

        var sorted = Emails(await ListAsync("/api/users?sort=email&desc=true"));
        Assert.Equal(sorted.OrderByDescending(email => email, StringComparer.Ordinal), sorted);
    }

    [Fact]
    public async Task PageSizeAboveTheLimit_IsRejected()
    {
        var admin = await fixture.LoginAsync(AuthApiFixture.AdminEmail);

        var response = await fixture.SendAsync(HttpMethod.Get, "/api/users?pageSize=500", access: admin.Access);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("request.invalid", await response.ReadErrorCodeAsync());
    }

    /// <summary>以管理員查詢列表並確認成功。</summary>
    private async Task<JsonElement> ListAsync(string url)
    {
        var admin = await fixture.LoginAsync(AuthApiFixture.AdminEmail);
        var response = await fixture.SendAsync(HttpMethod.Get, url, access: admin.Access);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.ReadJsonAsync();
    }

    /// <summary>取出這一頁的電子郵件。</summary>
    private static List<string> Emails(JsonElement page) =>
        [.. page.GetProperty("items").EnumerateArray().Select(user => user.GetProperty("email").GetString()!)];
}

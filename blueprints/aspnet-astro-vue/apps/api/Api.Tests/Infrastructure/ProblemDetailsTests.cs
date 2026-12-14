using System.Net;
using {{projectName.pascal}}.Api.Tests.Modules.Accounts;

namespace {{projectName.pascal}}.Api.Tests.Infrastructure;

/// <summary>
/// 驗證錯誤回應的統一格式：一律是 ProblemDetails 且帶 errorCode。業務錯誤用具名代號，
/// 欄位驗證、未登入與缺少權限等沒有指定代號的錯誤依狀態碼補上通用代號，前端不需要比對 title 文字。
/// </summary>
public sealed class ProblemDetailsTests(AuthApiFixture fixture) : IClassFixture<AuthApiFixture>
{
    [Fact]
    public async Task BusinessErrors_CarryTheirOwnErrorCode()
    {
        var wrongPassword = await fixture.Client.SendJsonAsync(HttpMethod.Post, "/api/auth/login", new { email = AuthApiFixture.StaffEmail, password = "wrong password!!" });
        Assert.Equal(HttpStatusCode.Unauthorized, wrongPassword.StatusCode);
        Assert.Equal("auth.invalid_credentials", await wrongPassword.ReadErrorCodeAsync());

        var admin = await fixture.LoginAsync(AuthApiFixture.AdminEmail);
        var missing = await fixture.SendAsync(HttpMethod.Put, "/api/users/999999/active", access: admin.Access, body: new { isActive = false });
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal("user.not_found", await missing.ReadErrorCodeAsync());
    }

    [Fact]
    public async Task GenericErrors_GetADefaultErrorCodeByStatus()
    {
        var invalid = await fixture.Client.SendJsonAsync(HttpMethod.Post, "/api/auth/login", new { email = "", password = "" });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        Assert.Equal("request.invalid", await invalid.ReadErrorCodeAsync());

        var anonymous = await fixture.SendAsync(HttpMethod.Get, "/api/auth/me");
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        Assert.Equal("auth.unauthenticated", await anonymous.ReadErrorCodeAsync());

        var staff = await fixture.LoginAsync(AuthApiFixture.StaffEmail);
        var forbidden = await fixture.SendAsync(HttpMethod.Get, "/api/users", access: staff.Access);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        Assert.Equal("auth.forbidden", await forbidden.ReadErrorCodeAsync());
    }
}

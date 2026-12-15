using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace {{projectName.pascal}}.Api.Tests.Infrastructure;

/// <summary>
/// 驗證對外部署設定：路徑前綴格式在啟動時檢查，refresh cookie 的 Path 帶上前綴、Secure 可由設定覆寫。
/// </summary>
public sealed class PublicHostingTests
{
    [Theory]
    [InlineData("")]
    [InlineData("/my-app")]
    [InlineData("/group/my_app")]
    public void FromConfiguration_AcceptsEmptyOrLowercasePath(string basePath)
    {
        Assert.Equal(basePath, PublicHosting.FromConfiguration(Configuration(("App:PublicBasePath", basePath))).BasePath);
    }

    [Theory]
    [InlineData("my-app")]
    [InlineData("/my-app/")]
    [InlineData("/My-App")]
    [InlineData("https://example.com/my-app")]
    public void FromConfiguration_RejectsInvalidPath(string basePath)
    {
        Assert.Throws<InvalidOperationException>(() => PublicHosting.FromConfiguration(Configuration(("App:PublicBasePath", basePath))));
    }

    [Fact]
    public void FromConfiguration_RejectsInvalidBoolean()
    {
        Assert.Throws<InvalidOperationException>(() => PublicHosting.FromConfiguration(Configuration(("App:RefreshCookieSecure", "yes"))));
    }

    [Fact]
    public void RefreshCookie_PathIncludesBasePath()
    {
        var cookie = WriteCookie(new PublicHosting("/my-app", null, false), host: "app.example.com");

        Assert.Contains("path=/my-app/api/auth", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("secure", cookie, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void RefreshCookie_SecureCanBeTurnedOffForPlainHttpHosts()
    {
        var cookie = WriteCookie(new PublicHosting(string.Empty, false, false), host: "192.168.1.20");

        Assert.Contains("path=/api/auth", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("secure", cookie, StringComparison.OrdinalIgnoreCase);
    }

    private static IConfiguration Configuration(params (string Key, string Value)[] values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values.Select(pair => new KeyValuePair<string, string?>(pair.Key, pair.Value))).Build();

    private static string WriteCookie(PublicHosting hosting, string host)
    {
        var services = new ServiceCollection().AddSingleton(hosting).BuildServiceProvider();
        var context = new DefaultHttpContext { RequestServices = services };
        context.Request.Host = new HostString(host);
        RefreshTokenCookie.Write(context.Request, context.Response, "token", DateTimeOffset.UtcNow.AddDays(1));
        return context.Response.Headers.SetCookie.ToString();
    }
}

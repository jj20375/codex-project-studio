using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace {{projectName.pascal}}.Api.Tests.Infrastructure;

/// <summary>
/// 確認只有明確標示公開的端點不需要登入：公開網站的端點放在 /api/public/ 底下，其餘只允許登入、換發、登出、服務狀態與檔案服務的內部回呼（另以秘密驗證）。
/// 新增公開端點時必須放在 /api/public/，或在這裡寫明理由加入清單。
/// </summary>
public sealed class AnonymousEndpointTests
{
    /// <summary>不在 /api/public/ 底下、但必須允許未登入呼叫的端點與理由。</summary>
    private static readonly HashSet<string> _allowed = new(StringComparer.Ordinal)
    {
        "POST /api/auth/login",
        "POST /api/auth/refresh",
        "POST /api/auth/logout",
        "GET /api/status",
        // 檔案服務的完成回呼，以內部秘密驗證且 nginx 不對外開放（勾選受控附件時才有）
        "POST /api/internal/files/{fileId:guid}/completed",
    };

    [Fact]
    public void OnlyExplicitlyPublicEndpointsAllowAnonymousAccess()
    {
        using var factory = new ApiFactory();
        var endpoints = factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>();
        var anonymous = endpoints
            .Where(endpoint => endpoint.Metadata.GetMetadata<IAllowAnonymous>() is not null)
            .SelectMany(endpoint => (endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["*"])
                .Select(method => $"{method} /{endpoint.RoutePattern.RawText?.TrimStart('/')}"))
            .ToList();

        var unexpected = anonymous.Where(route => !_allowed.Contains(route) && !route.Contains(" /api/public/", StringComparison.Ordinal)).ToList();
        Assert.True(unexpected.Count == 0, "未預期的公開端點：" + string.Join("、", unexpected));
        Assert.All(anonymous.Where(route => route.Contains(" /api/public/", StringComparison.Ordinal)), route => Assert.StartsWith("GET ", route, StringComparison.Ordinal));
    }

    [Fact]
    public void EndpointsUnderThePublicPrefixAllowAnonymousAccess()
    {
        using var factory = new ApiFactory();
        var publicEndpoints = factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(endpoint => endpoint.RoutePattern.RawText?.TrimStart('/').StartsWith("api/public/", StringComparison.Ordinal) == true);
        Assert.All(publicEndpoints, endpoint => Assert.NotNull(endpoint.Metadata.GetMetadata<IAllowAnonymous>()));
    }
}

using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.DependencyInjection.Extensions;
using {{projectName.pascal}}.Api.Infrastructure;
using {{projectName.pascal}}.Api.Infrastructure.Realtime;

namespace {{projectName.pascal}}.Api.Modules.Realtime;

/// <summary>
/// 即時推送能力的入口：註冊 SignalR、以 SignalR 取代預設的空推送，並把 Hub 掛在 /api/hubs/app。
/// Hub 放在 /api 底下，沿用既有的同源 /api 轉送（nginx、開發代理、IIS 與子路徑部署都不必另加路由），只需要允許 WebSocket 升級。
/// </summary>
public sealed class RealtimeModule : IAppModule
{
    /// <summary>Hub 的路徑。</summary>
    public const string HubPath = "/api/hubs/app";

    /// <inheritdoc />
    public void Register(IServiceCollection services)
    {
        services.AddSignalR();
        services.Replace(ServiceDescriptor.Singleton<IRealtimePush, SignalRRealtimePush>());
        // 瀏覽器的 WebSocket 不能帶 Authorization 標頭，SignalR 把 access token 放在查詢字串；只在 Hub 路徑採用，其他端點仍只認標頭
        services.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme, options =>
        {
            var previous = options.Events.OnMessageReceived;
            options.Events.OnMessageReceived = async context =>
            {
                await previous(context);
                var token = context.Request.Query["access_token"].ToString();
                if (string.IsNullOrEmpty(context.Token) && token.Length > 0 && context.HttpContext.Request.Path.StartsWithSegments(HubPath, StringComparison.Ordinal))
                {
                    context.Token = token;
                }
            };
        });
    }

    /// <inheritdoc />
    public void MapEndpoints(IEndpointRouteBuilder endpoints)
    {
        // access token 到期時伺服器主動斷線，前端換發新的 token 後重新連線；帳號停用或權限變更後舊 token 也就無法再連上
        endpoints.MapHub<AppHub>(HubPath, options => options.CloseOnAuthenticationExpiration = true).RequireAuthorization();
    }
}

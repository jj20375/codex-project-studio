using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Realtime;

/// <summary>
/// 全站共用的即時推送 Hub：只負責把伺服器的事件送到瀏覽器，不提供任何可由瀏覽器呼叫的方法。
/// 連線時依登入 token 加入「使用者」與「租戶」群組，群組只由伺服器決定，瀏覽器無法自行加入別人的群組。
/// </summary>
[Authorize]
public sealed class AppHub : Hub
{
    /// <inheritdoc />
    public override async Task OnConnectedAsync()
    {
        if (Context.User is not { } user || AuthClaims.UserId(user) is not { } userId)
        {
            Context.Abort();
            return;
        }

        await Groups.AddToGroupAsync(Context.ConnectionId, RealtimeGroups.User(userId));
        await Groups.AddToGroupAsync(Context.ConnectionId, RealtimeGroups.Tenant(AuthClaims.TenantId(user)));
        await base.OnConnectedAsync();
    }
}

/// <summary>
/// 群組名稱；連線斷開時 SignalR 會自動移出所有群組。
/// </summary>
public static class RealtimeGroups
{
    /// <summary>
    /// 某位使用者的所有連線（多個分頁、多台裝置）。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <returns>群組名稱。</returns>
    public static string User(long userId) => $"user:{userId}";

    /// <summary>
    /// 某個租戶的所有連線；平台層或未啟用多組織時為 tenant:none。
    /// </summary>
    /// <param name="tenantId">租戶。</param>
    /// <returns>群組名稱。</returns>
    public static string Tenant(long? tenantId) => tenantId is { } id ? $"tenant:{id}" : "tenant:none";
}

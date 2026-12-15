using Microsoft.AspNetCore.SignalR;
using {{projectName.pascal}}.Api.Infrastructure.Realtime;

namespace {{projectName.pascal}}.Api.Modules.Realtime;

/// <summary>
/// 以 SignalR 實作的即時推送。只在這個 API 程序內有效；部署多個 API 實例時需要另加 backplane（例如 Redis），否則只有連到同一實例的使用者收得到。
/// 推送失敗只記錄警告，不影響呼叫端的業務流程。
/// </summary>
/// <param name="hub">Hub 的伺服器端操作。</param>
/// <param name="logger">記錄推送失敗。</param>
public sealed partial class SignalRRealtimePush(IHubContext<AppHub> hub, ILogger<SignalRRealtimePush> logger) : IRealtimePush
{
    /// <inheritdoc />
    public async Task ToUsersAsync(IReadOnlyCollection<long> userIds, string eventName, object payload, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(userIds);
        if (userIds.Count == 0)
        {
            return;
        }

        try
        {
            await hub.Clients.Groups([.. userIds.Select(RealtimeGroups.User)]).SendAsync(eventName, payload, cancellationToken);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            LogPushFailed(eventName, exception);
        }
    }

    /// <inheritdoc />
    public async Task ToTenantAsync(long? tenantId, string eventName, object payload, CancellationToken cancellationToken)
    {
        try
        {
            await hub.Clients.Group(RealtimeGroups.Tenant(tenantId)).SendAsync(eventName, payload, cancellationToken);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            LogPushFailed(eventName, exception);
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "即時推送 {EventName} 失敗")]
    private partial void LogPushFailed(string eventName, Exception exception);
}

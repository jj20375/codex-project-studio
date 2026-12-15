namespace {{projectName.pascal}}.Api.Infrastructure.Realtime;

/// <summary>
/// 把事件即時推送給線上的使用者。業務模組只依賴這個介面：沒有勾選即時推送能力時是空動作（前端改以定期查詢取得最新狀態），
/// 勾選後由 SignalR 實作取代。推送只是提示，內容以 API 查詢為準；收件人看不看得到資料由呼叫端先依權限決定。
/// </summary>
public interface IRealtimePush
{
    /// <summary>
    /// 推送給指定的使用者（同一人開多個分頁都會收到）。
    /// </summary>
    /// <param name="userIds">收件人帳號。</param>
    /// <param name="eventName">事件名稱，格式為「資源.動作」（例如 notification.created）。</param>
    /// <param name="payload">事件內容，會序列化成 JSON；不要放收件人不該看到的資料。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task ToUsersAsync(IReadOnlyCollection<long> userIds, string eventName, object payload, CancellationToken cancellationToken);

    /// <summary>
    /// 推送給某個租戶的所有線上使用者；沒有啟用多組織時 tenantId 為 null，代表全部線上使用者。
    /// </summary>
    /// <param name="tenantId">租戶；平台層或未啟用多組織時為 null。</param>
    /// <param name="eventName">事件名稱，格式為「資源.動作」。</param>
    /// <param name="payload">事件內容，會序列化成 JSON。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task ToTenantAsync(long? tenantId, string eventName, object payload, CancellationToken cancellationToken);
}

/// <summary>
/// 沒有勾選即時推送能力時的預設實作：什麼都不做。
/// </summary>
public sealed class NoRealtimePush : IRealtimePush
{
    /// <inheritdoc />
    public Task ToUsersAsync(IReadOnlyCollection<long> userIds, string eventName, object payload, CancellationToken cancellationToken) => Task.CompletedTask;

    /// <inheritdoc />
    public Task ToTenantAsync(long? tenantId, string eventName, object payload, CancellationToken cancellationToken) => Task.CompletedTask;
}

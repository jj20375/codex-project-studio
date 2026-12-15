using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Notifications;

/// <summary>
/// 其他模組產生站內通知的入口（注入這個介面即可，不直接寫資料表）。收件人會先依目前租戶、帳號是否啟用、
/// 需要的權限與相關資料的可見性過濾，看不到的人不會收到；勾選即時推送能力時，線上的收件人會立即收到提示。
/// 背景工作沒有登入者，呼叫前要以 ICurrentTenant.Use(租戶) 切到收件人的租戶。
/// </summary>
public interface INotificationSender
{
    /// <summary>
    /// 產生通知。
    /// </summary>
    /// <param name="message">通知內容與可見條件。</param>
    /// <param name="userIds">候選收件人帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>實際收到通知的帳號。</returns>
    Task<IReadOnlyList<long>> SendAsync(NotificationMessage message, IReadOnlyCollection<long> userIds, CancellationToken cancellationToken);
}

/// <summary>
/// 一則要送出的通知。
/// </summary>
/// <param name="TypeCode">通知類型代號（「資源.事件」或單一 snake_case，例如 quote.approved、announcement）。</param>
/// <param name="Title">標題，最多 200 字。</param>
/// <param name="Body">內文，最多 2000 字；只有標題時為 null。</param>
/// <param name="LinkPath">點選後前往的站內路徑（以 / 開頭、不含對外前綴）；沒有連結時為 null。</param>
/// <param name="ResourceType">相關業務資料類型；設定時必須有對應的 <see cref="INotificationResourcePolicy"/>，否則沒有人會收到。</param>
/// <param name="ResourceId">相關業務資料識別碼；與 <paramref name="ResourceType"/> 一起設定。</param>
/// <param name="PermissionCode">收件人必須擁有的權限代號；任何登入者都可看時為 null。</param>
/// <param name="DedupeKey">去重鍵：同一位收件人同一個鍵只會收到一次（例如 quote.approved:123）；不需要去重時為 null。</param>
public sealed record NotificationMessage(
    string TypeCode,
    string Title,
    string? Body = null,
    string? LinkPath = null,
    string? ResourceType = null,
    long? ResourceId = null,
    string? PermissionCode = null,
    string? DedupeKey = null);

/// <summary>
/// 某一種業務資料的通知可見性：業務模組實作並註冊成 Scoped（例如 services.AddScoped&lt;INotificationResourcePolicy, QuoteNotificationPolicy&gt;()），
/// 依收件人目前的權限與資料範圍回答看得到哪些資料。產生通知與查詢通知時都會呼叫，收件人失去可見性後通知就不再出現。
/// </summary>
public interface INotificationResourcePolicy
{
    /// <summary>業務資料類型代號（snake_case，例如 quote），對應 notifications.resource_type。</summary>
    string ResourceType { get; }

    /// <summary>
    /// 收件人看得到其中哪些資料。
    /// </summary>
    /// <param name="actor">收件人。</param>
    /// <param name="resourceIds">要檢查的資料識別碼。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>看得到的識別碼。</returns>
    Task<IReadOnlySet<long>> VisibleAsync(Actor actor, IReadOnlyCollection<long> resourceIds, CancellationToken cancellationToken);
}

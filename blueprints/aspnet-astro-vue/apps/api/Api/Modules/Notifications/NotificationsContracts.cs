using System.ComponentModel.DataAnnotations;

namespace {{projectName.pascal}}.Api.Modules.Notifications;

/// <summary>
/// 通知列表的查詢條件。
/// </summary>
public sealed class NotificationListQuery
{
    /// <summary>只列未讀。</summary>
    public bool Unread { get; init; }

    /// <summary>頁碼，從 1 開始。</summary>
    [Range(1, 1_000_000, ErrorMessage = "頁碼須從 1 開始")]
    public int Page { get; init; } = 1;

    /// <summary>每頁筆數。</summary>
    [Range(1, 50, ErrorMessage = "每頁筆數須為 1 到 50")]
    public int PageSize { get; init; } = 10;
}

/// <summary>
/// 一則通知。
/// </summary>
/// <param name="Id">識別碼。</param>
/// <param name="TypeCode">通知類型代號。</param>
/// <param name="Title">標題。</param>
/// <param name="Body">內文；沒有時為 null。</param>
/// <param name="LinkPath">點選後前往的站內路徑；沒有時為 null。</param>
/// <param name="CreatedAt">產生時間（UTC）。</param>
/// <param name="ReadAt">已讀時間（UTC）；未讀為 null。</param>
public sealed record NotificationResponse(long Id, string TypeCode, string Title, string? Body, string? LinkPath, DateTime CreatedAt, DateTime? ReadAt);

/// <summary>
/// 通知列表；未讀數與總數都已依收件人目前的權限過濾。
/// </summary>
/// <param name="Total">符合條件的總筆數。</param>
/// <param name="UnreadCount">未讀筆數（不受「只列未讀」影響）。</param>
/// <param name="Page">頁碼。</param>
/// <param name="PageSize">每頁筆數。</param>
/// <param name="Items">這一頁的通知，未讀在前、新的在前。</param>
public sealed record NotificationListResponse(int Total, int UnreadCount, int Page, int PageSize, IReadOnlyList<NotificationResponse> Items);

/// <summary>
/// 未讀數。
/// </summary>
/// <param name="UnreadCount">未讀筆數。</param>
public sealed record UnreadCountResponse(int UnreadCount);

/// <summary>
/// 從管理頁發送公告的請求。
/// </summary>
/// <param name="Title">標題。</param>
/// <param name="Body">內文。</param>
/// <param name="LinkPath">點選後前往的站內路徑（以 / 開頭）。</param>
/// <param name="UserIds">收件人帳號；不在目前租戶、已停用或缺少權限的帳號會被略過。</param>
/// <param name="PermissionCode">收件人必須擁有的權限代號；任何人可看時為 null。</param>
public sealed record SendNotificationRequest(
    [Required(ErrorMessage = "請填寫標題"), StringLength(200, MinimumLength = 1, ErrorMessage = "標題須為 1 到 200 字")] string Title,
    [StringLength(2000, ErrorMessage = "內文最多 2000 字")] string? Body,
    [StringLength(300, ErrorMessage = "連結最多 300 字"), RegularExpression("^/(?!/)\\S*$", ErrorMessage = "連結須為以 / 開頭的站內路徑")] string? LinkPath,
    [Required(ErrorMessage = "請選擇收件人"), MinLength(1, ErrorMessage = "請選擇收件人"), MaxLength(500, ErrorMessage = "一次最多 500 位收件人")] IReadOnlyList<long> UserIds,
    [StringLength(100, ErrorMessage = "權限代號最多 100 字")] string? PermissionCode);

/// <summary>
/// 發送結果。
/// </summary>
/// <param name="DeliveredCount">實際收到通知的人數。</param>
public sealed record SendNotificationResponse(int DeliveredCount);

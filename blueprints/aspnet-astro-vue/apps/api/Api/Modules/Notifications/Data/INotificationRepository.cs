namespace {{projectName.pascal}}.Api.Modules.Notifications.Data;

/// <summary>
/// 站內通知的資料存取。查詢一律限定收件人本人；租戶由資料庫內容的查詢過濾器處理。
/// </summary>
public interface INotificationRepository
{
    /// <summary>
    /// 列出收件人最近的通知摘要（只含過濾權限與可見性需要的欄位），新的在前。
    /// </summary>
    /// <param name="userId">收件人。</param>
    /// <param name="take">最多筆數。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>通知摘要。</returns>
    Task<IReadOnlyList<NotificationHeader>> ListHeadersAsync(long userId, int take, CancellationToken cancellationToken);

    /// <summary>
    /// 依識別碼取出收件人的通知。
    /// </summary>
    /// <param name="userId">收件人。</param>
    /// <param name="ids">識別碼。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>找到的通知（順序不定）。</returns>
    Task<IReadOnlyList<NotificationEntity>> FindManyAsync(long userId, IReadOnlyCollection<long> ids, CancellationToken cancellationToken);

    /// <summary>
    /// 把收件人的通知標成已讀；已讀的不變。
    /// </summary>
    /// <param name="userId">收件人。</param>
    /// <param name="ids">要標記的通知；null 代表全部未讀。</param>
    /// <param name="now">已讀時間（UTC）。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這次標成已讀的筆數。</returns>
    Task<int> MarkReadAsync(long userId, IReadOnlyCollection<long>? ids, DateTime now, CancellationToken cancellationToken);

    /// <summary>
    /// 從指定帳號中找出目前租戶內仍啟用的帳號。
    /// </summary>
    /// <param name="userIds">候選帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>啟用中的帳號。</returns>
    Task<IReadOnlyList<long>> ActiveUserIdsAsync(IReadOnlyCollection<long> userIds, CancellationToken cancellationToken);

    /// <summary>
    /// 找出已經收過同一個去重鍵的收件人。
    /// </summary>
    /// <param name="userIds">候選收件人。</param>
    /// <param name="dedupeKey">去重鍵。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>已收過的收件人。</returns>
    Task<IReadOnlySet<long>> UsersWithDedupeKeyAsync(IReadOnlyCollection<long> userIds, string dedupeKey, CancellationToken cancellationToken);

    /// <summary>
    /// 新增通知並存檔。
    /// </summary>
    /// <param name="notifications">通知。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task AddAsync(IReadOnlyCollection<NotificationEntity> notifications, CancellationToken cancellationToken);

    /// <summary>
    /// 刪除所有租戶中建立早於指定時間的通知（保留期限屆滿）。
    /// </summary>
    /// <param name="createdBefore">建立時間早於此值的會被刪除（UTC）。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>刪除筆數。</returns>
    Task<int> DeleteOlderThanAsync(DateTime createdBefore, CancellationToken cancellationToken);
}

/// <summary>
/// 過濾通知可見性需要的欄位。
/// </summary>
/// <param name="Id">識別碼。</param>
/// <param name="PermissionCode">收件人必須擁有的權限；不限時為 null。</param>
/// <param name="ResourceType">相關業務資料類型；不關聯時為 null。</param>
/// <param name="ResourceId">相關業務資料識別碼；不關聯時為 null。</param>
/// <param name="IsRead">是否已讀。</param>
public sealed record NotificationHeader(long Id, string? PermissionCode, string? ResourceType, long? ResourceId, bool IsRead);

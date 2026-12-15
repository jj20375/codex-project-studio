using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Realtime;
using {{projectName.pascal}}.Api.Modules.Access;
using {{projectName.pascal}}.Api.Modules.Audit;
using {{projectName.pascal}}.Api.Modules.Notifications.Data;

namespace {{projectName.pascal}}.Api.Modules.Notifications;

/// <summary>
/// 站內通知的業務規則：產生時依收件人的租戶、啟用狀態、權限與資料可見性過濾；查詢時再依收件人「目前」的權限與可見性過濾一次，
/// 收件人失去權限後就看不到相關通知。新通知存好後透過 <see cref="IRealtimePush"/> 提示線上的收件人（沒有勾選即時推送時為空動作）。
/// </summary>
/// <param name="repository">通知資料。</param>
/// <param name="access">收件人的有效權限。</param>
/// <param name="resources">各業務資料類型的可見性。</param>
/// <param name="push">即時推送。</param>
/// <param name="audit">稽核紀錄。</param>
/// <param name="clock">時間來源。</param>
public sealed class NotificationsService(
    INotificationRepository repository,
    IAccessEvaluator access,
    IEnumerable<INotificationResourcePolicy> resources,
    IRealtimePush push,
    IAuditTrail audit,
    TimeProvider clock) : INotificationSender
{
    /// <summary>新通知推送給線上收件人的事件名稱。</summary>
    public const string CreatedEvent = "notification.created";

    /// <summary>列表最多檢查的最近通知筆數；更舊的通知由保留期限清除。</summary>
    private const int MaxVisible = 1000;

    /// <summary>
    /// 列出登入者看得到的通知。
    /// </summary>
    /// <param name="actor">登入者。</param>
    /// <param name="query">只列未讀與分頁。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這一頁的通知與未讀數。</returns>
    public async Task<NotificationListResponse> ListAsync(Actor actor, NotificationListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var visible = await VisibleAsync(actor, cancellationToken);
        var unreadCount = visible.Count(header => !header.IsRead);
        var matched = query.Unread ? visible.Where(header => !header.IsRead).ToList() : visible;
        // 未讀在前，同樣已讀狀態下新的在前（摘要本來就依時間由新到舊排序）
        var ids = matched.OrderBy(header => header.IsRead).Skip((query.Page - 1) * query.PageSize).Take(query.PageSize).Select(header => header.Id).ToList();
        var rows = (await repository.FindManyAsync(actor.UserId, ids, cancellationToken)).ToDictionary(row => row.Id);
        var items = ids.Where(rows.ContainsKey).Select(id => ToResponse(rows[id])).ToList();
        return new NotificationListResponse(matched.Count, unreadCount, query.Page, query.PageSize, items);
    }

    /// <summary>
    /// 登入者的未讀數。
    /// </summary>
    /// <param name="actor">登入者。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>未讀筆數。</returns>
    public async Task<UnreadCountResponse> UnreadCountAsync(Actor actor, CancellationToken cancellationToken) =>
        new((await VisibleAsync(actor, cancellationToken)).Count(header => !header.IsRead));

    /// <summary>
    /// 把一則通知標成已讀；只能標記自己看得到的通知。
    /// </summary>
    /// <param name="actor">登入者。</param>
    /// <param name="id">通知識別碼。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>結果；不是自己的或已看不到的通知回找不到。</returns>
    public async Task<AccessResult> MarkReadAsync(Actor actor, long id, CancellationToken cancellationToken)
    {
        var visible = await VisibleAsync(actor, cancellationToken);
        if (!visible.Any(header => header.Id == id))
        {
            return new AccessResult(AccessOutcome.NotFound, "找不到這則通知", ErrorCode: "notification.not_found");
        }

        await repository.MarkReadAsync(actor.UserId, [id], clock.GetUtcNow().UtcDateTime, cancellationToken);
        return AccessResult.Ok;
    }

    /// <summary>
    /// 把登入者看得到的未讀通知全部標成已讀。
    /// </summary>
    /// <param name="actor">登入者。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    public async Task MarkAllReadAsync(Actor actor, CancellationToken cancellationToken)
    {
        var unread = (await VisibleAsync(actor, cancellationToken)).Where(header => !header.IsRead).Select(header => header.Id).ToList();
        if (unread.Count > 0)
        {
            await repository.MarkReadAsync(actor.UserId, unread, clock.GetUtcNow().UtcDateTime, cancellationToken);
        }
    }

    /// <summary>
    /// 從管理頁發送公告。
    /// </summary>
    /// <param name="actor">發送者。</param>
    /// <param name="request">內容與收件人。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>實際收到的人數。</returns>
    public async Task<AccessResult<SendNotificationResponse>> SendAnnouncementAsync(Actor actor, SendNotificationRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var permission = string.IsNullOrWhiteSpace(request.PermissionCode) ? null : request.PermissionCode.Trim();
        if (permission is not null && PermissionCatalog.Find(permission) is null)
        {
            return new(AccessOutcome.Invalid, Message: "沒有這個權限代號", ErrorCode: "notification.permission_unknown");
        }

        var message = new NotificationMessage("announcement", request.Title.Trim(), Blank(request.Body), Blank(request.LinkPath), PermissionCode: permission);
        audit.Record(new AuditEntry(actor, "notification.send", "notification", null, $"發送公告「{message.Title}」", After: new { message.Title, message.LinkPath, request.UserIds.Count, permission }));
        var delivered = await SendAsync(message, request.UserIds, cancellationToken);
        return new(AccessOutcome.Succeeded, new SendNotificationResponse(delivered.Count));
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<long>> SendAsync(NotificationMessage message, IReadOnlyCollection<long> userIds, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(message);
        ArgumentNullException.ThrowIfNull(userIds);
        Validate(message);
        var candidates = await repository.ActiveUserIdsAsync([.. userIds.Distinct()], cancellationToken);
        var recipients = new List<long>();
        foreach (var userId in candidates)
        {
            if (await CanSeeAsync(new Actor(userId, string.Empty), message.PermissionCode, message.ResourceType, message.ResourceId, cancellationToken))
            {
                recipients.Add(userId);
            }
        }

        if (message.DedupeKey is { } key && recipients.Count > 0)
        {
            var already = await repository.UsersWithDedupeKeyAsync(recipients, key, cancellationToken);
            recipients.RemoveAll(already.Contains);
        }

        if (recipients.Count == 0)
        {
            return recipients;
        }

        await repository.AddAsync([.. recipients.Select(userId => new NotificationEntity
        {
            UserId = userId,
            TypeCode = message.TypeCode,
            Title = message.Title,
            Body = message.Body,
            LinkPath = message.LinkPath,
            ResourceType = message.ResourceType,
            ResourceId = message.ResourceId,
            PermissionCode = message.PermissionCode,
            DedupeKey = message.DedupeKey,
        })], cancellationToken);
        // 推送只是提示：內容以 API 查詢為準，推送失敗不影響通知本身
        await push.ToUsersAsync(recipients, CreatedEvent, new { message.TypeCode, message.Title }, cancellationToken);
        return recipients;
    }

    /// <summary>登入者目前看得到的通知摘要：權限仍在、相關資料仍可見。</summary>
    private async Task<List<NotificationHeader>> VisibleAsync(Actor actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        var userAccess = await access.GetAsync(actor.UserId, cancellationToken);
        if (userAccess is null)
        {
            return [];
        }

        var headers = (await repository.ListHeadersAsync(actor.UserId, MaxVisible, cancellationToken))
            .Where(header => header.PermissionCode is null || userAccess.Permissions.Contains(header.PermissionCode))
            .ToList();
        var hidden = new HashSet<long>();
        foreach (var group in headers.Where(header => header.ResourceType is not null).GroupBy(header => header.ResourceType!))
        {
            var policy = resources.FirstOrDefault(resource => resource.ResourceType == group.Key);
            var visible = policy is null
                ? new HashSet<long>()
                : await policy.VisibleAsync(actor, [.. group.Select(header => header.ResourceId ?? 0).Distinct()], cancellationToken);
            hidden.UnionWith(group.Where(header => !visible.Contains(header.ResourceId ?? 0)).Select(header => header.Id));
        }

        return [.. headers.Where(header => !hidden.Contains(header.Id))];
    }

    /// <summary>收件人是否擁有權限並看得到相關資料；未註冊的資料類型一律看不到。</summary>
    private async Task<bool> CanSeeAsync(Actor actor, string? permissionCode, string? resourceType, long? resourceId, CancellationToken cancellationToken)
    {
        if (permissionCode is not null)
        {
            var userAccess = await access.GetAsync(actor.UserId, cancellationToken);
            if (userAccess is null || !userAccess.Permissions.Contains(permissionCode))
            {
                return false;
            }
        }

        if (resourceType is null)
        {
            return true;
        }

        var policy = resources.FirstOrDefault(resource => resource.ResourceType == resourceType);
        return policy is not null && (await policy.VisibleAsync(actor, [resourceId ?? 0], cancellationToken)).Contains(resourceId ?? 0);
    }

    /// <summary>檢查呼叫端給的內容；這是程式錯誤，不是使用者輸入錯誤，所以直接丟出例外。</summary>
    private static void Validate(NotificationMessage message)
    {
        if (string.IsNullOrWhiteSpace(message.TypeCode) || message.TypeCode.Length > 100)
        {
            throw new ArgumentException("通知類型代號不可為空且最多 100 字", nameof(message));
        }

        if (string.IsNullOrWhiteSpace(message.Title) || message.Title.Length > 200 || message.Body?.Length > 2000)
        {
            throw new ArgumentException("通知標題須為 1 到 200 字、內文最多 2000 字", nameof(message));
        }

        if (message.LinkPath is { } link && (!link.StartsWith('/') || link.StartsWith("//", StringComparison.Ordinal) || link.Length > 300))
        {
            throw new ArgumentException("通知連結須為以 / 開頭的站內路徑", nameof(message));
        }

        if ((message.ResourceType is null) != (message.ResourceId is null))
        {
            throw new ArgumentException("相關資料的類型與識別碼要一起設定", nameof(message));
        }
    }

    /// <summary>空白字串視為沒有填。</summary>
    private static string? Blank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    /// <summary>轉成回應契約。</summary>
    private static NotificationResponse ToResponse(NotificationEntity row) =>
        new(row.Id, row.TypeCode, row.Title, row.Body, row.LinkPath, row.CreatedAt, row.ReadAt);
}

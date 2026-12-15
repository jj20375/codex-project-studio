using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Notifications;

/// <summary>
/// 站內通知的權限：查看自己的通知只需要登入，發送公告需要權限。
/// </summary>
public sealed class NotificationPermissionGroup : IPermissionGroup
{
    /// <summary>從管理頁發送公告給指定帳號。</summary>
    public const string NotificationCreate = "notification.create";

    /// <inheritdoc />
    public IEnumerable<PermissionDefinition> Definitions =>
    [
        new(NotificationCreate, "站內通知", "發送"),
    ];
}

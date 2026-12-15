namespace {{projectName.pascal}}.Api.Modules.Notifications;

/// <summary>
/// 站內通知的設定（appsettings 的 Notifications 區段，或環境變數 Notifications__RetentionDays）。
/// </summary>
public sealed class NotificationSettings
{
    /// <summary>設定區段名稱。</summary>
    public const string Section = "Notifications";

    /// <summary>通知保留天數，超過的由清理工作刪除；也限制了列表最多查詢的範圍。</summary>
    public int RetentionDays { get; set; } = 90;

    /// <summary>清理工作的執行間隔（分鐘）。</summary>
    public int CleanupMinutes { get; set; } = 60;
}

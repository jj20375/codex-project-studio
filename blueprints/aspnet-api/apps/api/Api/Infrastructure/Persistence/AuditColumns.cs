namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 每張資料表都有的時間欄位（created_at、updated_at，DATETIME(6)、UTC）。
/// 由 <see cref="AuditStampInterceptor"/> 在儲存時統一寫入，Service 不手動設定，新增時兩者相同。
/// </summary>
public interface IHasTimestamps
{
    /// <summary>建立時間（UTC）；新增後不再變動。</summary>
    DateTime CreatedAt { get; set; }

    /// <summary>最後更新時間（UTC）；新增時與建立時間相同，之後每次修改都更新。</summary>
    DateTime UpdatedAt { get; set; }
}

/// <summary>
/// 業務表（使用者在畫面上建立或維護的資料）另加的操作者欄位（created_by、updated_by）。
/// 值是目前登入者的帳號識別碼；命令列、背景工作或登入流程等沒有登入者時為 null。
/// </summary>
public interface IHasActors
{
    /// <summary>建立者帳號；系統自動建立時為 null。</summary>
    long? CreatedBy { get; set; }

    /// <summary>最後更新者帳號；系統自動更新時為 null。</summary>
    long? UpdatedBy { get; set; }
}

/// <summary>
/// 需要保留刪除紀錄的資料表：以 deleted_at 軟刪除（null 代表未刪除），不使用 is_deleted 布林旗標。
/// 對這類 Entity 呼叫 Remove 時，<see cref="AuditStampInterceptor"/> 會改成填入刪除時間與刪除者；
/// 查詢過濾器預設排除已刪除資料，確實需要看已刪除資料的地方以 IgnoreQueryFilters 查詢並說明原因。
/// </summary>
public interface ISoftDeletable
{
    /// <summary>刪除時間（UTC）；未刪除為 null。</summary>
    DateTime? DeletedAt { get; set; }

    /// <summary>刪除者帳號；未刪除或系統自動刪除時為 null。</summary>
    long? DeletedBy { get; set; }
}

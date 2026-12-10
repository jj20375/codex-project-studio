using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Audit;

/// <summary>
/// 寫入稽核紀錄。紀錄只加進這次的變更，與業務資料在同一次儲存（同一個交易）寫入，業務失敗時紀錄也不會留下。
/// </summary>
public interface IAuditTrail
{
    /// <summary>
    /// 記錄一筆異動；呼叫端之後要儲存變更。
    /// </summary>
    /// <param name="entry">異動內容，不可含密碼、token 或其他秘密。</param>
    void Record(AuditEntry entry);
}

/// <summary>
/// 一筆異動。
/// </summary>
/// <param name="Actor">操作者；系統自動執行（例如建立管理員指令）為 null。</param>
/// <param name="Action">動作代號，格式為「資源.動作」（例如 user.create）。</param>
/// <param name="TargetType">目標資源類型（例如 user、role）。</param>
/// <param name="TargetId">目標資源識別碼。</param>
/// <param name="Summary">給人看的異動摘要。</param>
/// <param name="Before">變更前內容，序列化成 JSON；不可含秘密。</param>
/// <param name="After">變更後內容，序列化成 JSON；不可含秘密。</param>
public sealed record AuditEntry(Actor? Actor, string Action, string TargetType, string? TargetId, string Summary, object? Before = null, object? After = null);

/// <summary>
/// 稽核紀錄清單中的一筆。
/// </summary>
/// <param name="Id">識別碼。</param>
/// <param name="ActorName">操作者顯示名稱。</param>
/// <param name="Action">動作代號。</param>
/// <param name="TargetType">目標資源類型。</param>
/// <param name="TargetId">目標資源識別碼。</param>
/// <param name="Summary">異動摘要。</param>
/// <param name="BeforeJson">變更前內容（JSON）。</param>
/// <param name="AfterJson">變更後內容（JSON）。</param>
/// <param name="CreatedAt">發生時間（UTC）。</param>
public sealed record AuditLogResponse(long Id, string ActorName, string Action, string TargetType, string? TargetId, string Summary, string? BeforeJson, string? AfterJson, DateTime CreatedAt);

using System.ComponentModel.DataAnnotations;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Modules.Access.Data;

namespace {{projectName.pascal}}.Api.Modules.Access;

/// <summary>
/// 權限目錄中的一個權限，畫面以資源為列、操作為欄排成權限矩陣。
/// </summary>
/// <param name="Code">權限代號。</param>
/// <param name="Resource">資源代號。</param>
/// <param name="ResourceName">資源顯示名稱。</param>
/// <param name="ActionName">操作顯示名稱。</param>
public sealed record PermissionResponse(string Code, string Resource, string ResourceName, string ActionName);

/// <summary>
/// 角色與它的權限。
/// </summary>
/// <param name="Id">識別碼。</param>
/// <param name="Name">名稱。</param>
/// <param name="Description">說明。</param>
/// <param name="SeedKey">預設角色代號；自訂角色為 null。</param>
/// <param name="IsLocked">是否為不能修改或刪除的系統管理員角色。</param>
/// <param name="Permissions">權限代號；系統管理員角色為全部權限。</param>
/// <param name="UserCount">使用中的帳號數。</param>
public sealed record RoleResponse(long Id, string Name, string? Description, string? SeedKey, bool IsLocked, IReadOnlyList<string> Permissions, int UserCount);

/// <summary>
/// 新增或修改角色的請求。
/// </summary>
/// <param name="Name">名稱。</param>
/// <param name="Description">說明。</param>
/// <param name="Permissions">權限代號；只能包含操作者自己擁有的權限。</param>
public sealed record SaveRoleRequest(
    [Required(ErrorMessage = "請填寫角色名稱"), StringLength(100, MinimumLength = 1, ErrorMessage = "角色名稱須為 1 到 100 字")] string Name,
    [StringLength(500, ErrorMessage = "角色說明最多 500 字")] string? Description,
    [Required(ErrorMessage = "請提供權限清單")] IReadOnlyList<string> Permissions);

/// <summary>
/// 帳號的授權設定與合併後的有效權限。
/// </summary>
/// <param name="UserId">帳號。</param>
/// <param name="Email">電子郵件。</param>
/// <param name="DisplayName">顯示名稱。</param>
/// <param name="IsActive">是否啟用；停用的帳號沒有任何有效權限。</param>
/// <param name="RoleId">角色。</param>
/// <param name="DataScope">資料範圍。</param>
/// <param name="Grants">個人加權與禁止（含已撤銷、已到期），新的在前。</param>
/// <param name="EffectivePermissions">合併後的有效權限，依字母排序。</param>
public sealed record UserAccessResponse(long UserId, string Email, string DisplayName, bool IsActive, long? RoleId, DataScope DataScope, IReadOnlyList<GrantResponse> Grants, IReadOnlyList<string> EffectivePermissions);

/// <summary>
/// 一筆個人加權或禁止。
/// </summary>
/// <param name="Id">識別碼。</param>
/// <param name="PermissionCode">權限代號。</param>
/// <param name="Effect">加權或禁止。</param>
/// <param name="Reason">原因。</param>
/// <param name="ExpiresAt">到期時間（UTC）。</param>
/// <param name="RevokedAt">撤銷時間（UTC）。</param>
/// <param name="CreatedAt">建立時間（UTC）。</param>
/// <param name="IsEffective">目前是否生效。</param>
public sealed record GrantResponse(long Id, string PermissionCode, GrantEffect Effect, string? Reason, DateTime? ExpiresAt, DateTime? RevokedAt, DateTime CreatedAt, bool IsEffective);

/// <summary>
/// 調整帳號角色與資料範圍的請求。
/// </summary>
/// <param name="RoleId">角色；null 代表取消角色。</param>
/// <param name="DataScope">資料範圍；不可超過操作者自己的範圍。</param>
public sealed record UpdateUserAccessRequest(long? RoleId, DataScope DataScope);

/// <summary>
/// 新增個人加權或禁止的請求。
/// </summary>
/// <param name="PermissionCode">權限代號；只能是操作者自己擁有的權限。</param>
/// <param name="Effect">加權或禁止。</param>
/// <param name="Reason">原因。</param>
/// <param name="ExpiresAt">到期時間（UTC）；永久有效為 null，有值時須晚於現在。</param>
public sealed record AddGrantRequest(
    [Required(ErrorMessage = "請選擇權限"), StringLength(100, ErrorMessage = "權限代號過長")] string PermissionCode,
    GrantEffect Effect,
    [StringLength(500, ErrorMessage = "原因最多 500 字")] string? Reason,
    DateTime? ExpiresAt);

/// <summary>
/// 授權管理操作的結果類型；Controller 依此決定 HTTP 狀態碼。
/// </summary>
public enum AccessOutcome
{
    /// <summary>成功。</summary>
    Succeeded,

    /// <summary>目標不存在或不屬於目前租戶。</summary>
    NotFound,

    /// <summary>超出操作者自己的權限或資料範圍、或想調整自己的授權。</summary>
    Forbidden,

    /// <summary>與既有資料衝突（例如角色名稱重複、角色仍有帳號使用）。</summary>
    Conflict,

    /// <summary>內容不合規則（例如未知的權限代號、到期時間已過、修改系統管理員角色）。</summary>
    Invalid,
}

/// <summary>
/// 授權管理操作的結果。
/// </summary>
/// <param name="Outcome">結果類型。</param>
/// <param name="Message">失敗時給使用者看的說明。</param>
/// <param name="ErrorCode">失敗時的錯誤代號（「資源.原因」），寫進 ProblemDetails 的 errorCode；未指定時依結果類型給通用代號。</param>
public record AccessResult(AccessOutcome Outcome, string? Message = null, string? ErrorCode = null)
{
    /// <summary>成功。</summary>
    public static AccessResult Ok { get; } = new(AccessOutcome.Succeeded);

    /// <summary>
    /// 把沒有內容的失敗結果轉成帶內容的結果型別。
    /// </summary>
    /// <typeparam name="T">成功時的內容。</typeparam>
    /// <returns>同樣的結果類型、說明與錯誤代號。</returns>
    public AccessResult<T> As<T>()
        where T : class => new(Outcome, null, Message, ErrorCode);
}

/// <summary>
/// 帶回傳內容的授權管理操作結果。
/// </summary>
/// <typeparam name="T">成功時的內容。</typeparam>
/// <param name="Outcome">結果類型。</param>
/// <param name="Value">成功時的內容。</param>
/// <param name="Message">失敗時給使用者看的說明。</param>
/// <param name="ErrorCode">失敗時的錯誤代號（「資源.原因」）。</param>
public sealed record AccessResult<T>(AccessOutcome Outcome, T? Value = default, string? Message = null, string? ErrorCode = null) : AccessResult(Outcome, Message, ErrorCode)
    where T : class;

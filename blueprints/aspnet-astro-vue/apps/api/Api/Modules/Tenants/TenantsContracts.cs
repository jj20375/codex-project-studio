using System.ComponentModel.DataAnnotations;
using {{projectName.pascal}}.Api.Modules.Accounts;

namespace {{projectName.pascal}}.Api.Modules.Tenants;

/// <summary>
/// 租戶清單中的一筆。
/// </summary>
/// <param name="Id">識別碼。</param>
/// <param name="Name">名稱。</param>
/// <param name="IsActive">是否啟用。</param>
/// <param name="PermissionCeiling">權限上限；null 代表不限制。</param>
/// <param name="UserCount">帳號數。</param>
/// <param name="CreatedAt">建立時間（UTC）。</param>
public sealed record TenantResponse(long Id, string Name, bool IsActive, IReadOnlyList<string>? PermissionCeiling, int UserCount, DateTime CreatedAt);

/// <summary>
/// 新增租戶與它的第一位管理員的請求；之後的帳號由該租戶的管理員自行建立。
/// </summary>
/// <param name="Name">租戶名稱。</param>
/// <param name="AdminEmail">第一位管理員的電子郵件。</param>
/// <param name="AdminDisplayName">第一位管理員的顯示名稱。</param>
/// <param name="AdminPassword">第一位管理員的初始密碼。</param>
public sealed record CreateTenantRequest(
    [Required(ErrorMessage = "請填寫租戶名稱"), StringLength(100, MinimumLength = 1, ErrorMessage = "租戶名稱須為 1 到 100 字")] string Name,
    [Required(ErrorMessage = "請填寫管理員電子郵件"), EmailAddress(ErrorMessage = "電子郵件格式不正確"), StringLength(256, ErrorMessage = "電子郵件過長")] string AdminEmail,
    [Required(ErrorMessage = "請填寫管理員名稱"), StringLength(100, MinimumLength = 1, ErrorMessage = "顯示名稱須為 1 到 100 字")] string AdminDisplayName,
    [Required(ErrorMessage = "請填寫管理員密碼"), StringLength(AccountsService.MaxPasswordLength, MinimumLength = AccountsService.MinPasswordLength, ErrorMessage = "密碼須為 12 到 128 字")] string AdminPassword);

/// <summary>
/// 修改租戶的請求。
/// </summary>
/// <param name="Name">名稱。</param>
/// <param name="IsActive">是否啟用。</param>
/// <param name="PermissionCeiling">權限上限；null 代表不限制。</param>
public sealed record UpdateTenantRequest(
    [Required(ErrorMessage = "請填寫租戶名稱"), StringLength(100, MinimumLength = 1, ErrorMessage = "租戶名稱須為 1 到 100 字")] string Name,
    bool IsActive,
    IReadOnlyList<string>? PermissionCeiling);

/// <summary>
/// 租戶管理的結果類型。
/// </summary>
public enum TenantOutcome
{
    /// <summary>成功。</summary>
    Succeeded,

    /// <summary>租戶不存在。</summary>
    NotFound,

    /// <summary>租戶名稱或管理員電子郵件已被使用。</summary>
    Conflict,

    /// <summary>內容不合規則（例如權限上限含不存在的代號）。</summary>
    Invalid,
}

/// <summary>
/// 租戶管理的結果。
/// </summary>
/// <param name="Outcome">結果類型。</param>
/// <param name="Tenant">成功時的租戶。</param>
/// <param name="Message">失敗時給使用者看的說明。</param>
/// <param name="ErrorCode">失敗時的錯誤代號（「資源.原因」），寫進 ProblemDetails 的 errorCode。</param>
public sealed record TenantResult(TenantOutcome Outcome, TenantResponse? Tenant = null, string? Message = null, string? ErrorCode = null);

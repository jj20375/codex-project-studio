using System.ComponentModel.DataAnnotations;

namespace {{projectName.pascal}}.Api.Modules.Accounts;

/// <summary>
/// 登入請求。
/// </summary>
/// <param name="Email">登入用電子郵件，不分大小寫。</param>
/// <param name="Password">密碼。</param>
public sealed record LoginRequest(
    [Required(ErrorMessage = "請填寫電子郵件"), StringLength(256, ErrorMessage = "電子郵件過長")] string Email,
    [Required(ErrorMessage = "請填寫密碼"), StringLength(AccountsService.MaxPasswordLength, ErrorMessage = "密碼過長")] string Password);

/// <summary>
/// 目前登入者的資料，前端依 <paramref name="Permissions"/> 決定要顯示哪些功能。
/// </summary>
/// <param name="Id">識別碼。</param>
/// <param name="Email">電子郵件。</param>
/// <param name="DisplayName">顯示名稱。</param>
/// <param name="Role">角色代號。</param>
/// <param name="Permissions">角色擁有的權限，依字母排序。</param>
public sealed record CurrentUserResponse(long Id, string Email, string DisplayName, string Role, IReadOnlyList<string> Permissions);

/// <summary>
/// 登入結果。
/// </summary>
/// <param name="Outcome">結果類型。</param>
/// <param name="User">成功時的登入者資料。</param>
/// <param name="SecurityStamp">成功時的安全戳記，寫進登入 Cookie。</param>
public sealed record LoginResult(LoginOutcome Outcome, CurrentUserResponse? User = null, string? SecurityStamp = null);

/// <summary>
/// 登入結果類型。
/// </summary>
public enum LoginOutcome
{
    /// <summary>登入成功。</summary>
    Succeeded,

    /// <summary>帳號不存在、已停用或密碼錯誤；三者回應相同，避免洩漏帳號是否存在。</summary>
    InvalidCredentials,

    /// <summary>連續失敗太多次，暫時鎖定。</summary>
    LockedOut,
}

/// <summary>
/// 帳號管理清單中的一筆帳號。
/// </summary>
/// <param name="Id">識別碼。</param>
/// <param name="Email">電子郵件。</param>
/// <param name="DisplayName">顯示名稱。</param>
/// <param name="Role">角色代號。</param>
/// <param name="IsActive">是否啟用。</param>
/// <param name="CreatedAt">建立時間（UTC）。</param>
public sealed record UserResponse(long Id, string Email, string DisplayName, string Role, bool IsActive, DateTimeOffset CreatedAt);

/// <summary>
/// 新增員工帳號的請求。
/// </summary>
/// <param name="Email">登入用電子郵件。</param>
/// <param name="DisplayName">顯示名稱。</param>
/// <param name="Role">角色代號，須為 AppRoles 定義的角色。</param>
/// <param name="Password">初始密碼。</param>
public sealed record CreateUserRequest(
    [Required(ErrorMessage = "請填寫電子郵件"), EmailAddress(ErrorMessage = "電子郵件格式不正確"), StringLength(256, ErrorMessage = "電子郵件過長")] string Email,
    [Required(ErrorMessage = "請填寫顯示名稱"), StringLength(100, MinimumLength = 1, ErrorMessage = "顯示名稱須為 1 到 100 字")] string DisplayName,
    [Required(ErrorMessage = "請選擇角色")] string Role,
    [Required(ErrorMessage = "請填寫密碼"), StringLength(AccountsService.MaxPasswordLength, MinimumLength = AccountsService.MinPasswordLength, ErrorMessage = "密碼須為 12 到 128 字")] string Password);

/// <summary>
/// 新增帳號的結果。
/// </summary>
/// <param name="Outcome">結果類型。</param>
/// <param name="User">成功時的新帳號。</param>
public sealed record CreateUserResult(CreateUserOutcome Outcome, UserResponse? User = null);

/// <summary>
/// 新增帳號的結果類型。
/// </summary>
public enum CreateUserOutcome
{
    /// <summary>新增成功。</summary>
    Created,

    /// <summary>電子郵件已有帳號。</summary>
    EmailTaken,

    /// <summary>角色不存在。</summary>
    UnknownRole,

    /// <summary>密碼長度不符規定（API 以外的入口，例如建立管理員指令，也要遵守）。</summary>
    InvalidPassword,
}

/// <summary>
/// 啟用或停用帳號的請求。
/// </summary>
/// <param name="IsActive">true 為啟用、false 為停用。</param>
public sealed record SetUserActiveRequest(bool IsActive);

/// <summary>
/// 啟用或停用帳號的結果。
/// </summary>
public enum SetUserActiveOutcome
{
    /// <summary>已更新。</summary>
    Updated,

    /// <summary>帳號不存在。</summary>
    NotFound,

    /// <summary>不能停用自己的帳號，避免系統沒有人能管理帳號。</summary>
    CannotDeactivateSelf,
}

using System.ComponentModel.DataAnnotations;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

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
/// <param name="RoleName">角色名稱，供畫面顯示；尚未指派角色為 null。</param>
/// <param name="DataScope">資料範圍。</param>
/// <param name="Permissions">目前的有效權限，依字母排序；只用來決定畫面要顯示哪些功能，真正的檢查在每個 API。</param>
/// <param name="IsPlatform">是否為平台帳號（啟用多組織且不屬於任何租戶），畫面據此顯示租戶管理。</param>
public sealed record CurrentUserResponse(long Id, string Email, string DisplayName, string? RoleName, DataScope DataScope, IReadOnlyList<string> Permissions, bool IsPlatform);

/// <summary>
/// 帳密驗證的結果；簽發 token 由登入狀態服務接手。
/// </summary>
/// <param name="Outcome">結果類型。</param>
/// <param name="User">成功時的登入者資料。</param>
/// <param name="AuthVersion">成功時帳號目前的授權版本，寫進 access token。</param>
public sealed record LoginResult(LoginOutcome Outcome, CurrentUserResponse? User = null, int? AuthVersion = null);

/// <summary>
/// 登入或換發成功後給前端的內容。refresh token 不在這裡：它只放在 HttpOnly Cookie，前端程式碰不到。
/// </summary>
/// <param name="AccessToken">短效的 access token（JWT），前端放在記憶體並以 Authorization 標頭送出，不存 localStorage。</param>
/// <param name="ExpiresAt">access token 到期時間（UTC）。</param>
/// <param name="User">登入者資料與權限。</param>
public sealed record SessionResponse(string AccessToken, DateTimeOffset ExpiresAt, CurrentUserResponse User);

/// <summary>
/// 一次簽發的結果：給前端的內容，加上要寫進 Cookie 的 refresh token。
/// </summary>
/// <param name="Session">給前端的內容。</param>
/// <param name="RefreshToken">refresh token 原文，只能寫進 HttpOnly Cookie，不可放進回應內容或紀錄。</param>
/// <param name="RefreshExpiresAt">refresh token 到期時間（UTC），也是 Cookie 的到期時間。</param>
public sealed record IssuedSession(SessionResponse Session, string RefreshToken, DateTimeOffset RefreshExpiresAt);

/// <summary>
/// 登入的結果（帳密驗證加簽發 token）。
/// </summary>
/// <param name="Outcome">結果類型。</param>
/// <param name="Issued">成功時簽發的內容。</param>
public sealed record LoginSessionResult(LoginOutcome Outcome, IssuedSession? Issued = null);

/// <summary>
/// 換發 refresh token 的結果類型。
/// </summary>
public enum RefreshOutcome
{
    /// <summary>換發成功。</summary>
    Succeeded,

    /// <summary>token 不存在、已撤銷、已到期，或是超過寬限時間後被重複使用（此時整次登入已撤銷）；前端須重新登入。</summary>
    Invalid,

    /// <summary>token 剛被另一個請求換發過（例如兩個分頁同時換發）；稍後重試即可拿到新的 token。</summary>
    Retry,
}

/// <summary>
/// 換發 refresh token 的結果。
/// </summary>
/// <param name="Outcome">結果類型。</param>
/// <param name="Issued">成功時簽發的內容。</param>
public sealed record RefreshResult(RefreshOutcome Outcome, IssuedSession? Issued = null);

/// <summary>
/// 換發時確認過仍然有效的登入者，連同目前的授權版本。
/// </summary>
/// <param name="User">登入者資料與目前可用的權限。</param>
/// <param name="AuthVersion">帳號目前的授權版本。</param>
public sealed record SessionUser(CurrentUserResponse User, int AuthVersion);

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
/// <param name="RoleId">角色；尚未指派為 null。</param>
/// <param name="RoleName">角色名稱。</param>
/// <param name="DataScope">資料範圍。</param>
/// <param name="IsActive">是否啟用。</param>
/// <param name="CreatedAt">建立時間（UTC）。</param>
public sealed record UserResponse(long Id, string Email, string DisplayName, long? RoleId, string? RoleName, DataScope DataScope, bool IsActive, DateTimeOffset CreatedAt);

/// <summary>
/// 新增員工帳號的請求。
/// </summary>
/// <param name="Email">登入用電子郵件。</param>
/// <param name="DisplayName">顯示名稱。</param>
/// <param name="Password">初始密碼。</param>
/// <param name="RoleId">角色；可先不指派，之後在帳號授權調整。</param>
/// <param name="DataScope">資料範圍，預設只看自己的資料。</param>
public sealed record CreateUserRequest(
    [Required(ErrorMessage = "請填寫電子郵件"), EmailAddress(ErrorMessage = "電子郵件格式不正確"), StringLength(256, ErrorMessage = "電子郵件過長")] string Email,
    [Required(ErrorMessage = "請填寫顯示名稱"), StringLength(100, MinimumLength = 1, ErrorMessage = "顯示名稱須為 1 到 100 字")] string DisplayName,
    [Required(ErrorMessage = "請填寫密碼"), StringLength(AccountsService.MaxPasswordLength, MinimumLength = AccountsService.MinPasswordLength, ErrorMessage = "密碼須為 12 到 128 字")] string Password,
    long? RoleId = null,
    DataScope DataScope = DataScope.Own);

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

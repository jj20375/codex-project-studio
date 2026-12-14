using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Http;

namespace {{projectName.pascal}}.Api.Modules.Accounts;

/// <summary>
/// 員工登入、換發、登出與查詢目前登入者。access token 由前端放在記憶體、以 Authorization 標頭送出；
/// refresh token 只放在 HttpOnly Cookie，前端程式碰不到，也不會出現在任何回應內容裡。
/// </summary>
/// <param name="sessions">登入狀態的簽發與維持。</param>
/// <param name="accounts">帳號業務邏輯。</param>
/// <param name="settings">登入設定，換發與登出用來檢查請求來源。</param>
[ApiController]
[Route("api/auth")]
[Authorize]
public sealed class AuthController(AuthSessionService sessions, AccountsService accounts, AuthSettings settings) : ControllerBase
{
    /// <summary>
    /// 以電子郵件與密碼登入，成功時回傳 access token 並把 refresh token 寫進 HttpOnly Cookie。
    /// </summary>
    /// <param name="request">登入請求。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>access token、到期時間與登入者資料；失敗時為 401（帳密錯誤）、423（暫時鎖定）或 429（嘗試太頻繁）。</returns>
    [HttpPost("login")]
    [AllowAnonymous]
    [EnableRateLimiting(AuthRegistration.LoginRateLimit)]
    public async Task<ActionResult<SessionResponse>> Login(LoginRequest request, CancellationToken cancellationToken)
    {
        var result = await sessions.LoginAsync(request, cancellationToken);
        if (result.Issued is not { } issued)
        {
            return result.Outcome == LoginOutcome.LockedOut
                ? this.Fail(StatusCodes.Status423Locked, "auth.locked_out", "登入失敗次數過多，帳號暫時鎖定，請稍後再試")
                : this.Fail(StatusCodes.Status401Unauthorized, "auth.invalid_credentials", "電子郵件或密碼不正確");
        }

        RefreshTokenCookie.Write(Request, Response, issued.RefreshToken, issued.RefreshExpiresAt);
        return issued.Session;
    }

    /// <summary>
    /// 用 Cookie 裡的 refresh token 換發新的 access token，refresh token 同時輪替。
    /// 靠 Cookie 驗證，所以要求自訂標頭並檢查請求來源，擋下跨站請求偽造。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>新的 access token；請求來源不被允許為 403，token 無效為 401（前端須重新登入），剛被另一個請求換發過為 409（請稍後重試）。</returns>
    [HttpPost("refresh")]
    [AllowAnonymous]
    [EnableRateLimiting(AuthRegistration.RefreshRateLimit)]
    public async Task<ActionResult<SessionResponse>> Refresh(CancellationToken cancellationToken)
    {
        if (!RefreshRequestGuard.IsAllowed(Request, settings))
        {
            return this.Fail(StatusCodes.Status403Forbidden, "auth.origin_rejected", "請求來源不被允許");
        }

        if (RefreshTokenCookie.Read(Request) is not { } token)
        {
            return this.Fail(StatusCodes.Status401Unauthorized, "auth.session_expired", "尚未登入或登入已失效，請重新登入");
        }

        var result = await sessions.RefreshAsync(token, cancellationToken);
        switch (result)
        {
            case { Outcome: RefreshOutcome.Succeeded, Issued: { } issued }:
                RefreshTokenCookie.Write(Request, Response, issued.RefreshToken, issued.RefreshExpiresAt);
                return issued.Session;
            case { Outcome: RefreshOutcome.Retry }:
                return this.Fail(StatusCodes.Status409Conflict, "auth.refresh_in_progress", "登入狀態正在更新，請稍後再試");
            default:
                RefreshTokenCookie.Delete(Request, Response);
                return this.Fail(StatusCodes.Status401Unauthorized, "auth.session_expired", "尚未登入或登入已失效，請重新登入");
        }
    }

    /// <summary>
    /// 登出：撤銷這次登入並清除 Cookie；未登入時呼叫也視為成功。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>204；請求來源不被允許為 403。</returns>
    [HttpPost("logout")]
    [AllowAnonymous]
    [EnableRateLimiting(AuthRegistration.RefreshRateLimit)]
    public async Task<IActionResult> Logout(CancellationToken cancellationToken)
    {
        if (!RefreshRequestGuard.IsAllowed(Request, settings))
        {
            return this.Fail(StatusCodes.Status403Forbidden, "auth.origin_rejected", "請求來源不被允許");
        }

        if (RefreshTokenCookie.Read(Request) is { } token)
        {
            await sessions.LogoutAsync(token, cancellationToken);
        }

        RefreshTokenCookie.Delete(Request, Response);
        return NoContent();
    }

    /// <summary>
    /// 取得目前登入者與其權限。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>登入者資料；未登入為 401。</returns>
    [HttpGet("me")]
    public async Task<ActionResult<CurrentUserResponse>> Me(CancellationToken cancellationToken)
    {
        var userId = AuthClaims.UserId(User);
        var user = userId is null ? null : await accounts.GetCurrentUserAsync(userId.Value, cancellationToken);
        return user is null ? Unauthorized() : user;
    }
}

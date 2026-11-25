using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Accounts;

/// <summary>
/// 員工登入、登出與查詢目前登入者。登入狀態存在 HttpOnly Cookie，前端不接觸任何權杖。
/// </summary>
/// <param name="service">帳號業務邏輯。</param>
[ApiController]
[Route("api/auth")]
[Authorize]
public sealed class AuthController(AccountsService service) : ControllerBase
{
    /// <summary>
    /// 以電子郵件與密碼登入，成功時寫入登入 Cookie。
    /// </summary>
    /// <param name="request">登入請求。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>登入者資料；失敗時為 401（帳密錯誤）或 423（暫時鎖定）。</returns>
    [HttpPost("login")]
    [AllowAnonymous]
    [EnableRateLimiting(AuthRegistration.LoginRateLimit)]
    public async Task<ActionResult<CurrentUserResponse>> Login(LoginRequest request, CancellationToken cancellationToken)
    {
        var result = await service.LoginAsync(request, cancellationToken);
        if (result is not { Outcome: LoginOutcome.Succeeded, User: { } user, SecurityStamp: { } stamp })
        {
            return result.Outcome == LoginOutcome.LockedOut
                ? Problem(statusCode: StatusCodes.Status423Locked, title: "登入失敗次數過多，帳號暫時鎖定，請稍後再試")
                : Problem(statusCode: StatusCodes.Status401Unauthorized, title: "電子郵件或密碼不正確");
        }

        var principal = AuthClaims.CreatePrincipal(user.Id, user.DisplayName, user.Role, stamp, CookieAuthenticationDefaults.AuthenticationScheme);
        await HttpContext.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, principal);
        return user;
    }

    /// <summary>
    /// 登出並清除登入 Cookie；未登入時呼叫也視為成功。
    /// </summary>
    /// <returns>204。</returns>
    [HttpPost("logout")]
    [AllowAnonymous]
    public async Task<NoContentResult> Logout()
    {
        await HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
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
        var user = userId is null ? null : await service.GetCurrentUserAsync(userId.Value, cancellationToken);
        return user is null ? Unauthorized() : user;
    }
}

using System.Globalization;
using System.Security.Claims;

namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 登入 Cookie 內的宣告（claim）格式集中在這裡，寫入（登入）與讀取（驗證、查詢目前使用者）共用同一份定義。
/// </summary>
public static class AuthClaims
{
    /// <summary>安全戳記的宣告名稱。</summary>
    public const string SecurityStamp = "security_stamp";

    /// <summary>
    /// 建立登入用的身分。
    /// </summary>
    /// <param name="userId">使用者識別碼。</param>
    /// <param name="displayName">顯示名稱。</param>
    /// <param name="role">角色代號。</param>
    /// <param name="securityStamp">登入當下的安全戳記。</param>
    /// <param name="authenticationType">驗證方式名稱，須與 Cookie 驗證的 scheme 相同。</param>
    /// <returns>可直接交給 SignInAsync 的身分。</returns>
    public static ClaimsPrincipal CreatePrincipal(long userId, string displayName, string role, string securityStamp, string authenticationType)
    {
        Claim[] claims =
        [
            new(ClaimTypes.NameIdentifier, userId.ToString(CultureInfo.InvariantCulture)),
            new(ClaimTypes.Name, displayName),
            new(ClaimTypes.Role, role),
            new(SecurityStamp, securityStamp),
        ];
        return new ClaimsPrincipal(new ClaimsIdentity(claims, authenticationType));
    }

    /// <summary>
    /// 讀取使用者識別碼。
    /// </summary>
    /// <param name="principal">目前的身分。</param>
    /// <returns>識別碼；未登入或格式不符時為 null。</returns>
    public static long? UserId(ClaimsPrincipal principal) =>
        long.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), NumberStyles.None, CultureInfo.InvariantCulture, out var id) ? id : null;
}

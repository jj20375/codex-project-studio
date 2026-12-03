using System.Globalization;
using System.Security.Claims;

namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// access token 內的宣告（claim）格式集中在這裡，發行（登入與換發）與讀取（驗證、查詢目前使用者）共用同一份定義。
/// 宣告名稱用短名稱（sub、role…），不使用 .NET 預設會自動對應的長名稱，避免對應規則讓讀取結果與發行不一致。
/// </summary>
public static class AuthClaims
{
    /// <summary>使用者識別碼的宣告名稱。</summary>
    public const string UserClaim = "sub";

    /// <summary>顯示名稱的宣告名稱。</summary>
    public const string NameClaim = "name";

    /// <summary>角色代號的宣告名稱；授權政策以它判斷權限。</summary>
    public const string RoleClaim = "role";

    /// <summary>授權版本的宣告名稱。</summary>
    public const string AuthVersionClaim = "auth_version";

    /// <summary>登入識別碼（refresh token 家族）的宣告名稱。</summary>
    public const string SessionClaim = "sid";

    /// <summary>
    /// 把登入者資料轉成要寫進 access token 的宣告。
    /// </summary>
    /// <param name="subject">登入者資料。</param>
    /// <returns>宣告清單。</returns>
    public static IReadOnlyList<Claim> CreateClaims(AccessTokenSubject subject) =>
    [
        new(UserClaim, subject.UserId.ToString(CultureInfo.InvariantCulture)),
        new(NameClaim, subject.DisplayName),
        new(RoleClaim, subject.Role),
        new(AuthVersionClaim, subject.AuthVersion.ToString(CultureInfo.InvariantCulture)),
        new(SessionClaim, subject.SessionId.ToString("D")),
    ];

    /// <summary>
    /// 讀取使用者識別碼。
    /// </summary>
    /// <param name="principal">目前的身分。</param>
    /// <returns>識別碼；未登入或格式不符時為 null。</returns>
    public static long? UserId(ClaimsPrincipal principal) =>
        long.TryParse(principal.FindFirstValue(UserClaim), NumberStyles.None, CultureInfo.InvariantCulture, out var id) ? id : null;

    /// <summary>
    /// 讀取授權版本。
    /// </summary>
    /// <param name="principal">目前的身分。</param>
    /// <returns>授權版本；缺少或格式不符時為 null。</returns>
    public static int? AuthVersion(ClaimsPrincipal principal) =>
        int.TryParse(principal.FindFirstValue(AuthVersionClaim), NumberStyles.None, CultureInfo.InvariantCulture, out var version) ? version : null;

    /// <summary>
    /// 讀取登入識別碼。
    /// </summary>
    /// <param name="principal">目前的身分。</param>
    /// <returns>登入識別碼；缺少或格式不符時為 null。</returns>
    public static Guid? SessionId(ClaimsPrincipal principal) =>
        Guid.TryParse(principal.FindFirstValue(SessionClaim), out var id) ? id : null;
}

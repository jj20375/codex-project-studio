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

    /// <summary>租戶識別碼的宣告名稱；只有啟用多組織、且帳號屬於某個租戶時才有。</summary>
    public const string TenantClaim = "tenant_id";

    /// <summary>授權版本的宣告名稱。</summary>
    public const string AuthVersionClaim = "auth_version";

    /// <summary>登入識別碼（refresh token 家族）的宣告名稱。</summary>
    public const string SessionClaim = "sid";

    /// <summary>
    /// 把登入者資料轉成要寫進 access token 的宣告。
    /// </summary>
    /// <param name="subject">登入者資料。</param>
    /// <returns>宣告清單；權限不寫進 token，每次請求才依資料庫判斷，改權限立即生效。</returns>
    public static IReadOnlyList<Claim> CreateClaims(AccessTokenSubject subject) =>
    [
        new(UserClaim, subject.UserId.ToString(CultureInfo.InvariantCulture)),
        new(NameClaim, subject.DisplayName),
        new(AuthVersionClaim, subject.AuthVersion.ToString(CultureInfo.InvariantCulture)),
        new(SessionClaim, subject.SessionId.ToString("D")),
        .. subject.ExtraClaims,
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

    /// <summary>
    /// 讀取租戶識別碼。
    /// </summary>
    /// <param name="principal">目前的身分；沒有請求時為 null。</param>
    /// <returns>租戶識別碼；平台帳號、未登入或沒有啟用多組織時為 null。</returns>
    public static long? TenantId(ClaimsPrincipal? principal) =>
        long.TryParse(principal?.FindFirstValue(TenantClaim), NumberStyles.None, CultureInfo.InvariantCulture, out var id) ? id : null;

    /// <summary>
    /// 取得執行操作的登入者。
    /// </summary>
    /// <param name="principal">目前的身分。</param>
    /// <returns>登入者；未登入時為 null。</returns>
    public static Actor? ActorOf(ClaimsPrincipal principal) =>
        UserId(principal) is { } id ? new Actor(id, principal.FindFirstValue(NameClaim) ?? string.Empty) : null;
}

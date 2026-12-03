namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 發行 access token 時要寫進去的登入者資料。
/// </summary>
/// <param name="UserId">帳號識別碼。</param>
/// <param name="DisplayName">顯示名稱。</param>
/// <param name="Role">角色代號，對應 <see cref="AppRoles"/>。權限不寫進 token，每次請求才依角色判斷。</param>
/// <param name="AuthVersion">發行當下的授權版本；帳號停用、改密碼或改角色時遞增，舊 token 因此立即失效。</param>
/// <param name="SessionId">這次登入的識別碼（refresh token 家族）；登出或偵測到盜用時整串撤銷，對應的 access token 也立即失效。</param>
public sealed record AccessTokenSubject(long UserId, string DisplayName, string Role, int AuthVersion, Guid SessionId);

/// <summary>
/// 已發行的 access token。
/// </summary>
/// <param name="Token">JWT 文字，由前端放在記憶體並以 Authorization 標頭送出。</param>
/// <param name="ExpiresAt">到期時間（UTC）。</param>
public sealed record IssuedAccessToken(string Token, DateTimeOffset ExpiresAt);

using System.Security.Claims;

namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 簽發 access token 所需的登入者資料。
/// </summary>
/// <param name="UserId">使用者識別碼。</param>
/// <param name="DisplayName">顯示名稱。</param>
/// <param name="AuthVersion">授權版本；每次請求比對資料庫，不同就視為登入失效。</param>
/// <param name="SessionId">這次登入的識別碼（refresh token 家族），登出或偵測盜用時整組撤銷。</param>
/// <param name="ExtraClaims">模組提供的額外宣告（例如多組織的 tenant_id）。</param>
public sealed record AccessTokenSubject(long UserId, string DisplayName, int AuthVersion, Guid SessionId, IReadOnlyList<Claim> ExtraClaims);

/// <summary>
/// 簽發結果。
/// </summary>
/// <param name="Token">JWT 字串。</param>
/// <param name="ExpiresAt">到期時間（UTC）。</param>
public sealed record IssuedAccessToken(string Token, DateTimeOffset ExpiresAt);

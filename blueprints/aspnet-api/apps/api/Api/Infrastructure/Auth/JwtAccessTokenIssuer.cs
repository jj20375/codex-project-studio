using System.Security.Claims;
using System.Text;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 以 HMAC-SHA256 簽章的 JWT 作為 access token。token 本身不含秘密，只含識別碼、角色與授權版本；
/// 每次請求仍會向資料庫確認帳號、授權版本與登入狀態，所以停用與登出立即生效，不必等 token 到期。
/// </summary>
/// <param name="settings">登入設定。</param>
/// <param name="timeProvider">時間來源，測試時可替換。</param>
public sealed class JwtAccessTokenIssuer(AuthSettings settings, TimeProvider timeProvider) : IAccessTokenIssuer
{
    private readonly SigningCredentials _credentials = new(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(settings.AccessTokenKey)), SecurityAlgorithms.HmacSha256);
    private readonly JsonWebTokenHandler _handler = new();

    /// <inheritdoc />
    public IssuedAccessToken Issue(AccessTokenSubject subject)
    {
        var now = timeProvider.GetUtcNow();
        var expires = now.AddMinutes(settings.AccessTokenMinutes);
        var descriptor = new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity(AuthClaims.CreateClaims(subject)),

            // 每張 token 都有自己的識別碼：同一秒內為同一個登入發行兩次也不會得到完全相同的 token
            Claims = new Dictionary<string, object> { [JwtRegisteredClaimNames.Jti] = Guid.NewGuid().ToString("N") },
            Issuer = settings.Issuer,
            Audience = settings.Audience,
            IssuedAt = now.UtcDateTime,
            NotBefore = now.UtcDateTime,
            Expires = expires.UtcDateTime,
            SigningCredentials = _credentials,
        };
        return new IssuedAccessToken(_handler.CreateToken(descriptor), expires);
    }
}

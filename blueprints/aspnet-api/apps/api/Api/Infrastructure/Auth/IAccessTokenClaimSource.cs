using System.Security.Claims;

namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 模組在簽發 access token 時加入的宣告（例如多組織的 tenant_id）；登入與換發都會呼叫。
/// </summary>
public interface IAccessTokenClaimSource
{
    /// <summary>
    /// 取得要加入的宣告。
    /// </summary>
    /// <param name="userId">登入者。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>宣告清單；沒有要加入的時候回傳空清單。</returns>
    Task<IReadOnlyList<Claim>> ClaimsForAsync(long userId, CancellationToken cancellationToken);
}

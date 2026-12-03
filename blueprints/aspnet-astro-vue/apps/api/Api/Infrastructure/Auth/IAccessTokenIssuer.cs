namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 發行 access token。以介面隔離，讓帳號 Service 不依賴 JWT 套件，也能用假的發行者測試。
/// </summary>
public interface IAccessTokenIssuer
{
    /// <summary>
    /// 為登入者發行一張短效的 access token。
    /// </summary>
    /// <param name="subject">要寫進 token 的登入者資料。</param>
    /// <returns>token 與到期時間。</returns>
    IssuedAccessToken Issue(AccessTokenSubject subject);
}

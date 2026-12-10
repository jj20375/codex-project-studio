namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 檢查 access token 代表的登入是否仍然有效。帳號停用、改角色或改密碼時授權版本遞增，登出或偵測到 token 被盜用時
/// 整個登入（refresh token 家族）被撤銷，舊的 access token 在下一次請求就失效，不必等到過期。
/// 實作在帳號模組，讓基礎設施不依賴業務模組。
/// </summary>
public interface IUserSessionValidator
{
    /// <summary>
    /// 確認帳號仍啟用、授權版本與 token 相同、這次登入沒有被撤銷。
    /// </summary>
    /// <param name="userId">token 內的使用者識別碼。</param>
    /// <param name="authVersion">token 內的授權版本。</param>
    /// <param name="sessionId">token 內的登入識別碼。</param>
    /// <param name="cancellationToken">請求取消時停止查詢。</param>
    /// <returns>仍有效時為 true。</returns>
    Task<bool> IsValidAsync(long userId, int authVersion, Guid sessionId, CancellationToken cancellationToken);
}

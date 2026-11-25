namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 檢查登入 Cookie 是否仍然有效。帳號停用、改角色或改密碼時會更換安全戳記，
/// 舊 Cookie 在下一次請求就失效，不必等到過期。實作在帳號模組，讓基礎設施不依賴業務模組。
/// </summary>
public interface IUserSessionValidator
{
    /// <summary>
    /// 確認帳號仍啟用且安全戳記與登入時相同。
    /// </summary>
    /// <param name="userId">Cookie 內的使用者識別碼。</param>
    /// <param name="securityStamp">Cookie 內的安全戳記。</param>
    /// <param name="cancellationToken">請求取消時停止查詢。</param>
    /// <returns>仍有效時為 true。</returns>
    Task<bool> IsValidAsync(long userId, string securityStamp, CancellationToken cancellationToken);
}

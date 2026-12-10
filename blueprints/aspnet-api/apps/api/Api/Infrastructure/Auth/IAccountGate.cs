namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 模組對登入的額外限制（例如所屬租戶停用後不能登入）；登入、換發與每次請求確認登入有效時都會檢查。
/// </summary>
public interface IAccountGate
{
    /// <summary>
    /// 帳號目前是否允許使用系統。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>允許時為 true。</returns>
    Task<bool> AllowsAsync(long userId, CancellationToken cancellationToken);
}

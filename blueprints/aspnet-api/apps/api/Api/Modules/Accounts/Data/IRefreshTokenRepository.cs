namespace {{projectName.pascal}}.Api.Modules.Accounts.Data;

/// <summary>
/// refresh token 的資料來源；以介面隔離，讓登入 Service 可以用假資料測試。
/// 所有「條件式更新」都在資料庫一次完成，避免兩個請求同時換發同一個 token 時各自成功。
/// </summary>
public interface IRefreshTokenRepository
{
    /// <summary>
    /// 新增 token 並寫入資料庫。
    /// </summary>
    /// <param name="token">新 token（只含雜湊）。</param>
    /// <param name="cancellationToken">要求取消時停止寫入。</param>
    /// <returns>非同步作業。</returns>
    Task AddAsync(RefreshTokenEntity token, CancellationToken cancellationToken);

    /// <summary>
    /// 以雜湊找 token，不論是否用過、撤銷或到期（由 Service 判斷）。
    /// </summary>
    /// <param name="tokenHash">token 原文的雜湊。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>token（不追蹤）；找不到時為 null。</returns>
    Task<RefreshTokenEntity?> FindByHashAsync(string tokenHash, CancellationToken cancellationToken);

    /// <summary>
    /// 把 token 標記為已換發，但只在它還沒用過、也沒被撤銷時才成功。
    /// </summary>
    /// <param name="id">token 識別碼。</param>
    /// <param name="usedAt">換發時間（UTC）。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>成功標記為 true；已被另一個請求搶先換發或撤銷時為 false。</returns>
    Task<bool> TryMarkUsedAsync(long id, DateTime usedAt, CancellationToken cancellationToken);

    /// <summary>
    /// 撤銷一次登入（整個家族）的所有 token。
    /// </summary>
    /// <param name="familyId">登入識別碼。</param>
    /// <param name="revokedAt">撤銷時間（UTC）。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>非同步作業。</returns>
    Task RevokeFamilyAsync(Guid familyId, DateTime revokedAt, CancellationToken cancellationToken);

    /// <summary>
    /// 撤銷某個帳號全部登入的所有 token。
    /// </summary>
    /// <param name="userId">帳號識別碼。</param>
    /// <param name="revokedAt">撤銷時間（UTC）。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>非同步作業。</returns>
    Task RevokeAllForUserAsync(long userId, DateTime revokedAt, CancellationToken cancellationToken);

    /// <summary>
    /// 這次登入是否仍然有效：家族裡至少有一個沒被撤銷、沒到期的 token。
    /// </summary>
    /// <param name="familyId">登入識別碼。</param>
    /// <param name="now">目前時間（UTC）。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>仍有效時為 true。</returns>
    Task<bool> IsFamilyActiveAsync(Guid familyId, DateTime now, CancellationToken cancellationToken);
}

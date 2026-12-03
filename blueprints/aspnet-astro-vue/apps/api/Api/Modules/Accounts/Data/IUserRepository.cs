namespace {{projectName.pascal}}.Api.Modules.Accounts.Data;

/// <summary>
/// 員工帳號的資料來源；以介面隔離，讓帳號 Service 可以用假資料測試。
/// </summary>
public interface IUserRepository
{
    /// <summary>
    /// 以電子郵件找帳號；回傳的物件會被追蹤，修改後呼叫 <see cref="SaveChangesAsync"/> 即可寫回。
    /// </summary>
    /// <param name="email">已正規化（小寫、去除空白）的電子郵件。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>帳號；找不到時為 null。</returns>
    Task<UserEntity?> FindByEmailAsync(string email, CancellationToken cancellationToken);

    /// <summary>
    /// 以識別碼找帳號；回傳的物件會被追蹤。
    /// </summary>
    /// <param name="id">識別碼。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>帳號；找不到時為 null。</returns>
    Task<UserEntity?> FindByIdAsync(long id, CancellationToken cancellationToken);

    /// <summary>
    /// 以識別碼找帳號，專供每次請求的登入有效性檢查與換發使用：不追蹤，所以不會把檢查時載入的物件留在請求的變更追蹤裡。
    /// </summary>
    /// <param name="id">識別碼。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>帳號（不追蹤）；找不到時為 null。</returns>
    Task<UserEntity?> FindForSessionAsync(long id, CancellationToken cancellationToken);

    /// <summary>
    /// 依建立順序列出全部帳號（不追蹤）。
    /// </summary>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>帳號清單。</returns>
    Task<IReadOnlyList<UserEntity>> ListAsync(CancellationToken cancellationToken);

    /// <summary>
    /// 新增帳號並寫入資料庫。
    /// </summary>
    /// <param name="user">新帳號。</param>
    /// <param name="cancellationToken">要求取消時停止寫入。</param>
    /// <returns>電子郵件已被使用（含同時新增的競爭情況）時為 false。</returns>
    Task<bool> AddAsync(UserEntity user, CancellationToken cancellationToken);

    /// <summary>
    /// 把追蹤中帳號的修改寫回資料庫。
    /// </summary>
    /// <param name="cancellationToken">要求取消時停止寫入。</param>
    /// <returns>非同步作業。</returns>
    Task SaveChangesAsync(CancellationToken cancellationToken);
}

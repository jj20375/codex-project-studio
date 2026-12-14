using {{projectName.pascal}}.Api.Infrastructure.Http;

namespace {{projectName.pascal}}.Api.Modules.Accounts.Data;

/// <summary>
/// 員工帳號的資料來源；以介面隔離，讓帳號 Service 可以用假資料測試。
/// </summary>
public interface IUserRepository
{
    /// <summary>
    /// 以電子郵件找帳號（跨所有租戶：登入時還不知道租戶，電子郵件全系統唯一）；回傳的物件會被追蹤，修改後呼叫 <see cref="SaveChangesAsync"/> 即可寫回。
    /// </summary>
    /// <param name="email">已正規化（小寫、去除空白）的電子郵件。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>帳號；找不到時為 null。</returns>
    Task<UserEntity?> FindByEmailAsync(string email, CancellationToken cancellationToken);

    /// <summary>
    /// 以識別碼找帳號，只找目前租戶內的帳號；回傳的物件會被追蹤。
    /// </summary>
    /// <param name="id">識別碼。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>帳號；找不到時為 null。</returns>
    Task<UserEntity?> FindByIdAsync(long id, CancellationToken cancellationToken);

    /// <summary>
    /// 以識別碼找帳號，專供每次請求的登入有效性檢查與換發使用：不追蹤，所以不會把檢查時載入的物件留在請求的變更追蹤裡；
    /// 換發時沒有 access token、還不知道租戶，因此跨所有租戶查詢（識別碼來自已驗證的 refresh token）。
    /// </summary>
    /// <param name="id">識別碼。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>帳號（不追蹤）；找不到時為 null。</returns>
    Task<UserEntity?> FindForSessionAsync(long id, CancellationToken cancellationToken);

    /// <summary>
    /// 依列表條件查詢目前租戶的帳號與角色名稱（不追蹤）；關鍵字比對電子郵件與顯示名稱，可排序 id、email、display_name、created_at，預設依 id。
    /// </summary>
    /// <param name="query">列表條件。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>這一頁的帳號與總筆數。</returns>
    Task<PagedResult<UserWithRole>> ListAsync(ListQuery query, CancellationToken cancellationToken);

    /// <summary>
    /// 取得目前租戶內角色的名稱，新增帳號時用來確認角色存在。
    /// </summary>
    /// <param name="roleId">角色。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>角色名稱；角色不存在或不屬於目前租戶時為 null。</returns>
    Task<string?> RoleNameAsync(long roleId, CancellationToken cancellationToken);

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

/// <summary>
/// 帳號與它的角色名稱。
/// </summary>
/// <param name="User">帳號（不追蹤）。</param>
/// <param name="RoleName">角色名稱；尚未指派為 null。</param>
public sealed record UserWithRole(UserEntity User, string? RoleName);

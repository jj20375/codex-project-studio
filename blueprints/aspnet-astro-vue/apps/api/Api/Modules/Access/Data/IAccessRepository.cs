using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Access.Data;

/// <summary>
/// 角色、角色權限、個人授權與帳號授權欄位的資料來源。
/// 計算有效權限的查詢（Subject、RolePermissionCodes、EffectiveGrants）以已驗證的帳號識別碼查詢、不套租戶過濾，
/// 登入與換發時還不知道租戶也能計算；其餘管理用的查詢一律只看目前租戶。
/// </summary>
public interface IAccessRepository
{
    /// <summary>
    /// 取得計算權限所需的帳號資料。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>帳號資料；帳號不存在時為 null。</returns>
    Task<AccessSubject?> FindSubjectAsync(long userId, CancellationToken cancellationToken);

    /// <summary>
    /// 取得角色擁有的權限代號。
    /// </summary>
    /// <param name="roleId">角色。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>權限代號。</returns>
    Task<IReadOnlyList<string>> RolePermissionCodesAsync(long roleId, CancellationToken cancellationToken);

    /// <summary>
    /// 取得帳號目前生效（未撤銷、未到期）的個人授權。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="now">目前時間（UTC）。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>個人授權（不追蹤）。</returns>
    Task<IReadOnlyList<UserGrantEntity>> EffectiveGrantsAsync(long userId, DateTime now, CancellationToken cancellationToken);

    /// <summary>
    /// 列出目前租戶的角色、權限與使用中的帳號數。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>依建立順序排列的角色。</returns>
    Task<IReadOnlyList<RoleSummary>> ListRolesAsync(CancellationToken cancellationToken);

    /// <summary>
    /// 找目前租戶的角色（追蹤）。
    /// </summary>
    /// <param name="roleId">角色。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>角色；不存在時為 null。</returns>
    Task<RoleEntity?> FindRoleAsync(long roleId, CancellationToken cancellationToken);

    /// <summary>
    /// 以預設角色代號找目前租戶的角色。
    /// </summary>
    /// <param name="seedKey">預設角色代號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>角色；不存在時為 null。</returns>
    Task<RoleEntity?> FindRoleBySeedKeyAsync(string seedKey, CancellationToken cancellationToken);

    /// <summary>
    /// 目前租戶是否已有同名角色。
    /// </summary>
    /// <param name="name">角色名稱。</param>
    /// <param name="exceptRoleId">修改時排除的角色自己。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>已有同名角色時為 true。</returns>
    Task<bool> RoleNameTakenAsync(string name, long? exceptRoleId, CancellationToken cancellationToken);

    /// <summary>
    /// 新增角色與它的權限，並寫入資料庫以取得識別碼。
    /// </summary>
    /// <param name="role">新角色。</param>
    /// <param name="permissionCodes">權限代號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task AddRoleAsync(RoleEntity role, IEnumerable<string> permissionCodes, CancellationToken cancellationToken);

    /// <summary>
    /// 把角色的權限換成指定清單（尚未儲存）。
    /// </summary>
    /// <param name="roleId">角色。</param>
    /// <param name="permissionCodes">新的權限代號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task ReplaceRolePermissionsAsync(long roleId, IReadOnlyCollection<string> permissionCodes, CancellationToken cancellationToken);

    /// <summary>
    /// 刪除角色（尚未儲存）；角色權限隨之刪除。
    /// </summary>
    /// <param name="role">角色。</param>
    void RemoveRole(RoleEntity role);

    /// <summary>
    /// 目前使用這個角色的帳號數。
    /// </summary>
    /// <param name="roleId">角色。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>帳號數。</returns>
    Task<int> CountUsersWithRoleAsync(long roleId, CancellationToken cancellationToken);

    /// <summary>
    /// 遞增使用這個角色的所有帳號的授權版本，讓它們重新換發 token、取得新的權限清單（尚未儲存）。
    /// </summary>
    /// <param name="roleId">角色。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task BumpAuthVersionForRoleAsync(long roleId, CancellationToken cancellationToken);

    /// <summary>
    /// 找目前租戶的帳號（追蹤），用來修改角色與資料範圍。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>帳號；不存在或不屬於目前租戶時為 null。</returns>
    Task<Accounts.Data.UserEntity?> FindUserAsync(long userId, CancellationToken cancellationToken);

    /// <summary>
    /// 列出帳號在目前租戶的全部個人授權（含已撤銷與已到期），新的在前。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>個人授權（不追蹤）。</returns>
    Task<IReadOnlyList<UserGrantEntity>> ListGrantsAsync(long userId, CancellationToken cancellationToken);

    /// <summary>
    /// 找一筆個人授權（追蹤）。
    /// </summary>
    /// <param name="userId">對象帳號。</param>
    /// <param name="grantId">個人授權。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>個人授權；不存在或不屬於這個帳號時為 null。</returns>
    Task<UserGrantEntity?> FindGrantAsync(long userId, long grantId, CancellationToken cancellationToken);

    /// <summary>
    /// 新增個人授權（尚未儲存）。
    /// </summary>
    /// <param name="grant">個人授權。</param>
    void AddGrant(UserGrantEntity grant);

    /// <summary>
    /// 儲存變更。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task SaveChangesAsync(CancellationToken cancellationToken);
}

/// <summary>
/// 計算權限所需的帳號資料。
/// </summary>
/// <param name="UserId">帳號。</param>
/// <param name="IsActive">是否啟用。</param>
/// <param name="RoleId">角色。</param>
/// <param name="RoleName">角色名稱。</param>
/// <param name="RoleSeedKey">角色的預設代號。</param>
/// <param name="DataScope">資料範圍。</param>
public sealed record AccessSubject(long UserId, bool IsActive, long? RoleId, string? RoleName, string? RoleSeedKey, DataScope DataScope);

/// <summary>
/// 角色與它的權限、使用中的帳號數。
/// </summary>
/// <param name="Role">角色（不追蹤）。</param>
/// <param name="PermissionCodes">權限代號。</param>
/// <param name="UserCount">使用中的帳號數。</param>
public sealed record RoleSummary(RoleEntity Role, IReadOnlyList<string> PermissionCodes, int UserCount);

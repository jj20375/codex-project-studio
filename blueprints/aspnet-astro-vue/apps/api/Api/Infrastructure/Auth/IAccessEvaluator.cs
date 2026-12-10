namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 計算帳號目前的有效權限與資料範圍；授權政策、畫面要顯示的功能與授予檢查都以它為準。由權限模組實作。
/// </summary>
public interface IAccessEvaluator
{
    /// <summary>
    /// 取得帳號目前的授權；每次都讀資料庫，改角色、加權或禁止後立即生效。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>授權；帳號不存在或已停用時為 null。</returns>
    Task<UserAccess?> GetAsync(long userId, CancellationToken cancellationToken);
}

/// <summary>
/// 帳號目前的授權。
/// </summary>
/// <param name="UserId">帳號。</param>
/// <param name="RoleId">角色；尚未指派時為 null。</param>
/// <param name="RoleName">角色名稱，供畫面顯示；平台帳號為「平台管理員」。</param>
/// <param name="DataScope">資料範圍。</param>
/// <param name="Permissions">有效權限代號 =（（角色授權 ∪ 個人加權）− 個人禁止）∩ 租戶權限上限。</param>
/// <param name="IsPlatform">是否為平台帳號（啟用多組織且不屬於任何租戶）；平台帳號只有平台層權限。</param>
public sealed record UserAccess(long UserId, long? RoleId, string? RoleName, DataScope DataScope, IReadOnlySet<string> Permissions, bool IsPlatform = false);

/// <summary>
/// 模組對有效授權的調整（例如多組織套用租戶權限上限、平台帳號只保留平台層權限），在角色與個人設定計算完之後依序套用。
/// </summary>
public interface IAccessAdjuster
{
    /// <summary>
    /// 調整授權。
    /// </summary>
    /// <param name="access">目前計算出的授權。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>調整後的授權。</returns>
    Task<UserAccess> AdjustAsync(UserAccess access, CancellationToken cancellationToken);
}

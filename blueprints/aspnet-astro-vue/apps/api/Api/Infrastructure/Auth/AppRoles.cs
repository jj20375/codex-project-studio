namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 員工角色與各角色擁有的權限。帳號只記錄角色代號，權限在每次請求時依這裡的對應判斷，
/// 因此調整對應後重新部署即生效，不必讓使用者重新登入。
/// </summary>
public static class AppRoles
{
    /// <summary>系統管理員：擁有全部權限。</summary>
    public const string Admin = "admin";

    /// <summary>一般員工：預設沒有管理權限，依專案需求在 <see cref="PermissionsByRole"/> 加上權限。</summary>
    public const string Staff = "staff";

    /// <summary>各角色擁有的權限；新增角色時加在這裡。</summary>
    public static readonly IReadOnlyDictionary<string, IReadOnlySet<string>> PermissionsByRole = new Dictionary<string, IReadOnlySet<string>>
    {
        [Admin] = new HashSet<string>(Permissions.All),
        [Staff] = new HashSet<string>(),
    };

    /// <summary>全部角色代號，用來驗證帳號的角色欄位。</summary>
    public static IEnumerable<string> All => PermissionsByRole.Keys;

    /// <summary>
    /// 查詢角色擁有的權限。
    /// </summary>
    /// <param name="role">角色代號。</param>
    /// <returns>權限清單；未知角色沒有任何權限。</returns>
    public static IReadOnlySet<string> PermissionsOf(string role) =>
        PermissionsByRole.TryGetValue(role, out var permissions) ? permissions : new HashSet<string>();

    /// <summary>
    /// 查詢擁有某權限的角色，供註冊授權政策使用。
    /// </summary>
    /// <param name="permission">權限代號。</param>
    /// <returns>擁有該權限的角色。</returns>
    public static string[] RolesWith(string permission) =>
        [.. PermissionsByRole.Where(pair => pair.Value.Contains(permission)).Select(pair => pair.Key)];
}

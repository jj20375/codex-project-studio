namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 帳號、角色與稽核的權限代號；每個權限都會註冊成同名的授權政策，Controller 以 <c>[Authorize(Policy = Permissions.X)]</c> 限定。
/// 代號格式為「資源.操作」：資源用單數 snake_case，操作用 read、create、update、delete 或具名的子功能（例如 <c>table_session.update</c>）。
/// 業務模組的權限寫在自己的 <see cref="IPermissionGroup"/>，不集中在這裡。
/// </summary>
public static class Permissions
{
    /// <summary>查看帳號清單。</summary>
    public const string UserRead = "user.read";

    /// <summary>新增帳號。</summary>
    public const string UserCreate = "user.create";

    /// <summary>修改帳號，包含啟用與停用。</summary>
    public const string UserUpdate = "user.update";

    /// <summary>調整帳號的角色、資料範圍與個人加權／禁止。</summary>
    public const string UserAccessUpdate = "user_access.update";

    /// <summary>查看角色與權限矩陣。</summary>
    public const string RoleRead = "role.read";

    /// <summary>新增角色。</summary>
    public const string RoleCreate = "role.create";

    /// <summary>修改角色名稱與權限。</summary>
    public const string RoleUpdate = "role.update";

    /// <summary>刪除角色。</summary>
    public const string RoleDelete = "role.delete";

    /// <summary>查看稽核紀錄。</summary>
    public const string AuditLogRead = "audit_log.read";
}

/// <summary>
/// 帳號、角色與稽核的權限清單（含畫面顯示名稱）。
/// </summary>
public sealed class AccountPermissionGroup : IPermissionGroup
{
    /// <inheritdoc />
    public IEnumerable<PermissionDefinition> Definitions =>
    [
        new(Permissions.UserRead, "帳號", "查看"),
        new(Permissions.UserCreate, "帳號", "新增"),
        new(Permissions.UserUpdate, "帳號", "修改"),
        new(Permissions.UserAccessUpdate, "帳號授權", "調整"),
        new(Permissions.RoleRead, "角色", "查看"),
        new(Permissions.RoleCreate, "角色", "新增"),
        new(Permissions.RoleUpdate, "角色", "修改"),
        new(Permissions.RoleDelete, "角色", "刪除"),
        new(Permissions.AuditLogRead, "稽核紀錄", "查看"),
    ];
}

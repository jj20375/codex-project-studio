namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 系統的權限清單；每個權限都會註冊成同名的授權政策，Controller 以 <c>[Authorize(Policy = Permissions.X)]</c> 限定。
/// 以「能做什麼」命名而不是以角色命名，角色調整時只需改 <see cref="AppRoles"/> 的對應，不用逐一修改 Controller。
/// 代號格式為「資源.操作」：資源用單數 snake_case，操作用 read、create、update、delete 或具名的子功能（例如 <c>table_session.update</c>）。
/// </summary>
public static class Permissions
{
    /// <summary>查看員工帳號清單。</summary>
    public const string UserRead = "user.read";

    /// <summary>新增員工帳號。</summary>
    public const string UserCreate = "user.create";

    /// <summary>修改員工帳號，包含啟用與停用。</summary>
    public const string UserUpdate = "user.update";

    /// <summary>全部權限；新增權限時一併加入，才會註冊成授權政策。</summary>
    public static readonly IReadOnlyList<string> All = [UserRead, UserCreate, UserUpdate];
}

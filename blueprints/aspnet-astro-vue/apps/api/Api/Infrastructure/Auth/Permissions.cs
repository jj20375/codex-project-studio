namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 系統的權限清單；每個權限都會註冊成同名的授權政策，Controller 以 <c>[Authorize(Policy = Permissions.X)]</c> 限定。
/// 以「能做什麼」命名而不是以角色命名，角色調整時只需改 <see cref="AppRoles"/> 的對應，不用逐一修改 Controller。
/// </summary>
public static class Permissions
{
    /// <summary>管理員工帳號：查看、新增、停用。</summary>
    public const string UsersManage = "users.manage";

    /// <summary>全部權限；新增權限時一併加入，才會註冊成授權政策。</summary>
    public static readonly IReadOnlyList<string> All = [UsersManage];
}

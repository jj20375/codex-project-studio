using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Modules.Access;

/// <summary>
/// 權限目錄：畫面的權限矩陣與個人授權選單都以這裡為準，不自行發明權限代號。
/// </summary>
[ApiController]
[Route("api/permissions")]
[Authorize(Policy = Permissions.RoleRead)]
public sealed class PermissionsController : ControllerBase
{
    /// <summary>
    /// 列出可以放進角色的權限。
    /// </summary>
    /// <returns>權限目錄。</returns>
    [HttpGet]
    public IReadOnlyList<PermissionResponse> List() => AccessService.ListPermissions();
}

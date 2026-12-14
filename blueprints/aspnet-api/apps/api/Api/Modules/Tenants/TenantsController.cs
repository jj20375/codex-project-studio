using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Modules.Access;

namespace {{projectName.pascal}}.Api.Modules.Tenants;

/// <summary>
/// 租戶管理；只有平台管理員擁有這些權限。
/// </summary>
/// <param name="service">租戶管理規則。</param>
[ApiController]
[Route("api/tenants")]
[Authorize]
public sealed class TenantsController(TenantsService service) : ControllerBase
{
    /// <summary>
    /// 列出全部租戶。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>租戶清單。</returns>
    [HttpGet]
    [Authorize(Policy = TenantPermissionGroup.TenantRead)]
    public Task<IReadOnlyList<TenantResponse>> List(CancellationToken cancellationToken) => service.ListAsync(cancellationToken);

    /// <summary>
    /// 租戶可用的權限目錄，供設定權限上限；平台帳號沒有租戶的角色權限，因此另開這個端點。
    /// </summary>
    /// <returns>租戶層的權限清單。</returns>
    [HttpGet("permissions")]
    [Authorize(Policy = TenantPermissionGroup.TenantRead)]
    public IReadOnlyList<PermissionResponse> ListPermissions() => AccessService.ListPermissions();

    /// <summary>
    /// 新增租戶與它的第一位管理員。
    /// </summary>
    /// <param name="request">租戶與管理員內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>新租戶；名稱或電子郵件重複為 409。</returns>
    [HttpPost]
    [Authorize(Policy = TenantPermissionGroup.TenantCreate)]
    public async Task<ActionResult<TenantResponse>> Create(CreateTenantRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.CreateAsync(actor, request, cancellationToken);
        return result.Tenant is { } tenant ? CreatedAtAction(nameof(List), tenant) : Failure(result);
    }

    /// <summary>
    /// 修改租戶名稱、啟用狀態與權限上限。
    /// </summary>
    /// <param name="id">租戶。</param>
    /// <param name="request">新的內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>修改後的租戶。</returns>
    [HttpPut("{id:long}")]
    [Authorize(Policy = TenantPermissionGroup.TenantUpdate)]
    public async Task<ActionResult<TenantResponse>> Update(long id, UpdateTenantRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.ActorOf(User) is not { } actor)
        {
            return Unauthorized();
        }

        var result = await service.UpdateAsync(actor, id, request, cancellationToken);
        return result.Tenant is { } tenant ? tenant : Failure(result);
    }

    /// <summary>把失敗結果轉成錯誤回應。</summary>
    private ObjectResult Failure(TenantResult result)
    {
        var status = result.Outcome switch
        {
            TenantOutcome.NotFound => StatusCodes.Status404NotFound,
            TenantOutcome.Conflict => StatusCodes.Status409Conflict,
            _ => StatusCodes.Status400BadRequest,
        };
        return this.Fail(status, result.ErrorCode ?? ApiProblems.DefaultCode(status), result.Message ?? "無法完成這個操作");
    }
}

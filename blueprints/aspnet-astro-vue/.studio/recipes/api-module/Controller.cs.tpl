using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace {{projectName.pascal}}.Api.Modules.{{name.pascal}};

/// <summary>
/// {{name.pascal}} 的 HTTP 入口：只處理路由、輸入驗證與回應格式，業務規則交給 <see cref="{{name.pascal}}Service"/>。
/// 預設只要求登入；需要限定權限時在本模組新增實作 IPermissionGroup 的權限定義，改成 [Authorize(Policy = 權限代號)]，再到角色權限頁勾給需要的角色。
/// </summary>
/// <param name="service">{{name.pascal}} 業務邏輯。</param>
[ApiController]
[Route("api/{{param.route}}")]
[Authorize]
public sealed class {{name.pascal}}Controller({{name.pascal}}Service service) : ControllerBase
{
    /// <summary>
    /// 列出 {{name.pascal}}；搜尋、排序與分頁一律由後端處理。
    /// </summary>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>{{name.pascal}} 清單。</returns>
    [HttpGet]
    public Task<IReadOnlyList<{{name.pascal}}Response>> List(CancellationToken cancellationToken) => service.ListAsync(cancellationToken);

    /// <summary>
    /// 新增一筆 {{name.pascal}}。
    /// </summary>
    /// <param name="request">新增內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>新增後的資料。</returns>
    [HttpPost]
    public async Task<ActionResult<{{name.pascal}}Response>> Create({{name.pascal}}Request request, CancellationToken cancellationToken)
    {
        var created = await service.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(List), created);
    }
}

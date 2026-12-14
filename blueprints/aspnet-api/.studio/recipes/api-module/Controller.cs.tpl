using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Http;

namespace {{projectName.pascal}}.Api.Modules.{{name.pascal}};

/// <summary>
/// {{name.pascal}} 的 HTTP 入口：只處理路由、輸入驗證與回應格式，業務規則交給 <see cref="{{name.pascal}}Service"/>。
/// 路由為 api/&lt;複數資源&gt;（kebab-case、不加版本號）；錯誤一律回 ProblemDetails 並帶 errorCode。
/// 預設只要求登入；需要限定權限時在本模組新增實作 IPermissionGroup 的權限定義，改成 [Authorize(Policy = 權限代號)]，再到角色權限頁勾給需要的角色。
/// </summary>
/// <param name="service">{{name.pascal}} 業務邏輯。</param>
[ApiController]
[Route("api/{{param.route}}")]
[Authorize]
public sealed class {{name.pascal}}Controller({{name.pascal}}Service service) : ControllerBase
{
    /// <summary>
    /// 依列表條件查詢 {{name.pascal}}；搜尋、排序與分頁一律由後端處理。
    /// </summary>
    /// <param name="query">列表條件：keyword、page、pageSize（預設 20、上限 200）、sort（id、name、created_at）、desc。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>{ total, page, pageSize, items }；條件超出範圍為 400。</returns>
    [HttpGet]
    public Task<PagedResult<{{name.pascal}}Response>> List([FromQuery] ListQuery query, CancellationToken cancellationToken) => service.ListAsync(query, cancellationToken);

    /// <summary>
    /// 取得一筆 {{name.pascal}}。
    /// </summary>
    /// <param name="id">識別碼。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>資料；找不到為 404（errorCode：{{name.snake}}.not_found）。</returns>
    [HttpGet("{id:long}")]
    public async Task<ActionResult<{{name.pascal}}Response>> Get(long id, CancellationToken cancellationToken) =>
        await service.GetAsync(id, cancellationToken) is { } item
            ? item
            : this.Fail(StatusCodes.Status404NotFound, "{{name.snake}}.not_found", "找不到這筆資料");

    /// <summary>
    /// 新增一筆 {{name.pascal}}。
    /// </summary>
    /// <param name="request">新增內容。</param>
    /// <param name="cancellationToken">用戶端中斷連線時取消。</param>
    /// <returns>新增後的資料；欄位不符為 400（errorCode：request.invalid）。</returns>
    [HttpPost]
    public async Task<ActionResult<{{name.pascal}}Response>> Create({{name.pascal}}Request request, CancellationToken cancellationToken)
    {
        var created = await service.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = created.Id }, created);
    }
}

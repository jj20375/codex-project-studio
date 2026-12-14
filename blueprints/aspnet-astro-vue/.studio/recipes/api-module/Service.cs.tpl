using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Modules.{{name.pascal}}.Data;

namespace {{projectName.pascal}}.Api.Modules.{{name.pascal}};

/// <summary>
/// {{name.pascal}} 的業務規則；不處理 HTTP，也不直接使用 EF Core，資料一律透過 <see cref="I{{name.pascal}}Repository"/>。
/// </summary>
/// <param name="repository">{{name.pascal}} 資料來源。</param>
public sealed class {{name.pascal}}Service(I{{name.pascal}}Repository repository)
{
    /// <summary>
    /// 依列表條件查詢 {{name.pascal}}。
    /// </summary>
    /// <param name="query">列表條件。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>這一頁的回應契約與總筆數。</returns>
    public async Task<PagedResult<{{name.pascal}}Response>> ListAsync(ListQuery query, CancellationToken cancellationToken) =>
        (await repository.ListAsync(query, cancellationToken)).Map(ToResponse);

    /// <summary>
    /// 取得一筆 {{name.pascal}}。
    /// </summary>
    /// <param name="id">識別碼。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>回應契約；找不到時為 null（Controller 回 404，errorCode 為 {{name.snake}}.not_found）。</returns>
    public async Task<{{name.pascal}}Response?> GetAsync(long id, CancellationToken cancellationToken) =>
        await repository.FindAsync(id, cancellationToken) is { } entity ? ToResponse(entity) : null;

    /// <summary>
    /// 新增一筆 {{name.pascal}}；名稱去除前後空白後儲存，建立時間與建立者由資料層寫入。
    /// </summary>
    /// <param name="request">新增內容。</param>
    /// <param name="cancellationToken">要求取消時停止寫入。</param>
    /// <returns>新增後的回應契約。</returns>
    public async Task<{{name.pascal}}Response> CreateAsync({{name.pascal}}Request request, CancellationToken cancellationToken)
    {
        var entity = new {{name.pascal}}Entity { Name = request.Name.Trim() };
        await repository.AddAsync(entity, cancellationToken);
        return ToResponse(entity);
    }

    /// <summary>Entity 轉成回應契約。</summary>
    private static {{name.pascal}}Response ToResponse({{name.pascal}}Entity entity) => new(entity.Id, entity.Name, entity.CreatedAt, entity.UpdatedAt);
}

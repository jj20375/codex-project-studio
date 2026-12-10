using {{projectName.pascal}}.Api.Modules.{{name.pascal}}.Data;

namespace {{projectName.pascal}}.Api.Modules.{{name.pascal}};

/// <summary>
/// {{name.pascal}} 的業務規則；不處理 HTTP，也不直接使用 EF Core，資料一律透過 <see cref="I{{name.pascal}}Repository"/>。
/// </summary>
/// <param name="repository">{{name.pascal}} 資料來源。</param>
/// <param name="timeProvider">時間來源，測試時可替換。</param>
public sealed class {{name.pascal}}Service(I{{name.pascal}}Repository repository, TimeProvider timeProvider)
{
    /// <summary>
    /// 列出全部 {{name.pascal}}。
    /// </summary>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>回應契約清單。</returns>
    public async Task<IReadOnlyList<{{name.pascal}}Response>> ListAsync(CancellationToken cancellationToken)
    {
        var entities = await repository.ListAsync(cancellationToken);
        return [.. entities.Select(ToResponse)];
    }

    /// <summary>
    /// 新增一筆 {{name.pascal}}；名稱去除前後空白後儲存。
    /// </summary>
    /// <param name="request">新增內容。</param>
    /// <param name="cancellationToken">要求取消時停止寫入。</param>
    /// <returns>新增後的回應契約。</returns>
    public async Task<{{name.pascal}}Response> CreateAsync({{name.pascal}}Request request, CancellationToken cancellationToken)
    {
        var entity = new {{name.pascal}}Entity { Name = request.Name.Trim(), CreatedAt = timeProvider.GetUtcNow() };
        await repository.AddAsync(entity, cancellationToken);
        return ToResponse(entity);
    }

    private static {{name.pascal}}Response ToResponse({{name.pascal}}Entity entity) => new(entity.Id, entity.Name, entity.CreatedAt);
}

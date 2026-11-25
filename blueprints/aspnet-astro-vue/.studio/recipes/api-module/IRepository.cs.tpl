namespace {{projectName.pascal}}.Api.Modules.{{name.pascal}}.Data;

/// <summary>
/// {{name.pascal}} 的資料來源；以介面隔離，讓 Service 可以用假資料測試。
/// </summary>
public interface I{{name.pascal}}Repository
{
    /// <summary>
    /// 依建立順序列出全部資料。
    /// </summary>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>資料清單。</returns>
    Task<IReadOnlyList<{{name.pascal}}Entity>> ListAsync(CancellationToken cancellationToken);

    /// <summary>
    /// 新增一筆資料並儲存。
    /// </summary>
    /// <param name="entity">要新增的資料。</param>
    /// <param name="cancellationToken">要求取消時停止寫入。</param>
    /// <returns>寫入完成的工作。</returns>
    Task AddAsync({{name.pascal}}Entity entity, CancellationToken cancellationToken);
}

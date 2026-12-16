using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.{{name.pascal}}.Data;

/// <summary>
/// 以 EF Core 存取 {{name.pascal}} 資料表；搜尋、排序與分頁都在資料庫查詢處理，業務查詢使用 LINQ，不寫原生 SQL。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class {{name.pascal}}Repository(AppDbContext db) : I{{name.pascal}}Repository
{
    /// <summary>可排序的欄位；只接受登記過的代號。</summary>
    private static readonly SortColumns<{{name.pascal}}Entity> _sortColumns = new SortColumns<{{name.pascal}}Entity>("id", defaultDesc: false)
        .Add("id", entity => entity.Id)
        .Add("name", entity => entity.Name)
        .Add("created_at", entity => entity.CreatedAt);

    /// <inheritdoc />
    public async Task<PagedResult<{{name.pascal}}Entity>> ListAsync(ListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var items = db.{{name.pascal}}.AsNoTracking();
        if (query.Term is { } term)
        {
            items = items.Where(entity => entity.Name.ToLower().Contains(term));
        }

        return await _sortColumns.Apply(items, query).ThenBy(entity => entity.Id).ToPageAsync(query, cancellationToken);
    }

    /// <inheritdoc />
    public Task<{{name.pascal}}Entity?> FindAsync(long id, CancellationToken cancellationToken) =>
        db.{{name.pascal}}.AsNoTracking().SingleOrDefaultAsync(entity => entity.Id == id, cancellationToken);

    /// <inheritdoc />
    public async Task AddAsync({{name.pascal}}Entity entity, CancellationToken cancellationToken)
    {
        db.{{name.pascal}}.Add(entity);
        await db.SaveChangesAsync(cancellationToken);
    }
}

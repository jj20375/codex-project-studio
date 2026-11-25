using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.{{name.pascal}}.Data;

/// <summary>
/// 以 EF Core 存取 {{name.pascal}} 資料表；業務查詢使用 LINQ，不寫原生 SQL。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class {{name.pascal}}Repository(AppDbContext db) : I{{name.pascal}}Repository
{
    /// <inheritdoc />
    public async Task<IReadOnlyList<{{name.pascal}}Entity>> ListAsync(CancellationToken cancellationToken) =>
        await db.{{name.pascal}}.AsNoTracking().OrderBy(entity => entity.Id).ToListAsync(cancellationToken);

    /// <inheritdoc />
    public async Task AddAsync({{name.pascal}}Entity entity, CancellationToken cancellationToken)
    {
        db.{{name.pascal}}.Add(entity);
        await db.SaveChangesAsync(cancellationToken);
    }
}

using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Modules.{{name.pascal}};
using {{projectName.pascal}}.Api.Modules.{{name.pascal}}.Data;

namespace {{projectName.pascal}}.Api.Tests.Modules.{{name.pascal}};

/// <summary>
/// 驗證 {{name.pascal}}Service 的業務規則，以記憶體假資料取代資料庫。
/// </summary>
public sealed class {{name.pascal}}ServiceTests
{
    [Fact]
    public async Task CreateAsync_TrimsNameAndListsIt()
    {
        var service = new {{name.pascal}}Service(new InMemory{{name.pascal}}Repository());

        var created = await service.CreateAsync(new {{name.pascal}}Request("  範例  "), TestContext.Current.CancellationToken);
        var listed = await service.ListAsync(new ListQuery(), TestContext.Current.CancellationToken);

        Assert.Equal("範例", created.Name);
        Assert.Equal(1, listed.Total);
        Assert.Equal(created.Id, Assert.Single(listed.Items).Id);
    }

    [Fact]
    public async Task GetAsync_ReturnsNullWhenMissing()
    {
        var service = new {{name.pascal}}Service(new InMemory{{name.pascal}}Repository());

        Assert.Null(await service.GetAsync(404, TestContext.Current.CancellationToken));
    }

    /// <summary>以清單模擬資料表；搜尋與排序交給資料庫的整合測試驗證。</summary>
    private sealed class InMemory{{name.pascal}}Repository : I{{name.pascal}}Repository
    {
        private readonly List<{{name.pascal}}Entity> _items = [];

        public Task<PagedResult<{{name.pascal}}Entity>> ListAsync(ListQuery query, CancellationToken cancellationToken) =>
            Task.FromResult(new PagedResult<{{name.pascal}}Entity>(_items.Count, query.Page, query.PageSize, [.. _items.Skip((query.Page - 1) * query.PageSize).Take(query.PageSize)]));

        public Task<{{name.pascal}}Entity?> FindAsync(long id, CancellationToken cancellationToken) =>
            Task.FromResult(_items.SingleOrDefault(item => item.Id == id));

        public Task AddAsync({{name.pascal}}Entity entity, CancellationToken cancellationToken)
        {
            entity.Id = _items.Count + 1;
            _items.Add(entity);
            return Task.CompletedTask;
        }
    }
}

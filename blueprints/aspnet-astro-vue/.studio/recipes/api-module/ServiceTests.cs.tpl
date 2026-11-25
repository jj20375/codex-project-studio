using {{projectName.pascal}}.Api.Modules.{{name.pascal}};
using {{projectName.pascal}}.Api.Modules.{{name.pascal}}.Data;

namespace {{projectName.pascal}}.Api.Tests.Modules.{{name.pascal}};

/// <summary>
/// 驗證 {{name.pascal}}Service 的業務規則，以記憶體假資料取代資料庫。
/// </summary>
public sealed class {{name.pascal}}ServiceTests
{
    [Fact]
    public async Task CreateAsync_TrimsNameAndUsesCurrentTime()
    {
        var now = new DateTimeOffset(2026, 1, 2, 3, 4, 5, TimeSpan.Zero);
        var repository = new InMemory{{name.pascal}}Repository();
        var service = new {{name.pascal}}Service(repository, new FixedTimeProvider(now));

        var created = await service.CreateAsync(new {{name.pascal}}Request("  範例  "), TestContext.Current.CancellationToken);
        var listed = await service.ListAsync(TestContext.Current.CancellationToken);

        Assert.Equal("範例", created.Name);
        Assert.Equal(now, created.CreatedAt);
        Assert.Single(listed);
    }

    /// <summary>以清單模擬資料表。</summary>
    private sealed class InMemory{{name.pascal}}Repository : I{{name.pascal}}Repository
    {
        private readonly List<{{name.pascal}}Entity> _items = [];

        public Task<IReadOnlyList<{{name.pascal}}Entity>> ListAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<{{name.pascal}}Entity>>([.. _items]);

        public Task AddAsync({{name.pascal}}Entity entity, CancellationToken cancellationToken)
        {
            entity.Id = _items.Count + 1;
            _items.Add(entity);
            return Task.CompletedTask;
        }
    }

    /// <summary>固定時間，讓結果可以比對。</summary>
    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}

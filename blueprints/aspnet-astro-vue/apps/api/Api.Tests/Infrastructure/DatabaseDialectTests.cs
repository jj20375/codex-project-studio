using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Tests.Infrastructure;

/// <summary>
/// 以專案實際選用的資料庫 provider（不是測試用的 SQLite）建立模型與建表 SQL，確認共同規範在這個資料庫成立：
/// 時間欄位為 6 位小數的 UTC 型別、每張表與每個欄位都有註解、名稱不超過資料庫的長度上限，以及唯一鍵衝突能被辨識。
/// 不需要連線資料庫；範本發布前的完整試建帶入所有資料庫時，逐一檢查每一種。
/// </summary>
public sealed class DatabaseDialectTests
{
    /// <summary>各資料庫識別字（資料表、欄位、索引、外鍵名稱）的長度上限。</summary>
    private static readonly Dictionary<string, int> _identifierLimits = new(StringComparer.Ordinal)
    {
        ["mariadb"] = 64,
        ["postgresql"] = 63,
        ["sqlserver"] = 128,
    };

    /// <summary>每種資料庫的建表 SQL 中，代表「註解有寫進資料庫」的語法。</summary>
    private static readonly Dictionary<string, string> _commentSyntax = new(StringComparer.Ordinal)
    {
        ["mariadb"] = "COMMENT",
        ["postgresql"] = "COMMENT ON COLUMN",
        ["sqlserver"] = "sp_addextendedproperty",
    };

    /// <summary>專案內的資料庫實作代號，供 Theory 逐一執行。</summary>
    public static TheoryData<string> Engines => [.. DatabaseDialects.Available.Select(dialect => dialect.Engine)];

    [Fact]
    public void Project_HasAtLeastOneDatabase()
    {
        Assert.NotEmpty(DatabaseDialects.Available);
    }

    [Theory]
    [MemberData(nameof(Engines))]
    public void TimestampColumns_UseTheUtcTypeOfTheDatabase(string engine)
    {
        var (dialect, model) = Load(engine);
        var problems = new List<string>();
        foreach (var (table, column, property) in Columns(model))
        {
            var clr = Nullable.GetUnderlyingType(property.ClrType) ?? property.ClrType;
            if ((clr == typeof(DateTime) || clr == typeof(DateTimeOffset)) && !string.Equals(property.GetColumnType(), dialect.TimestampStoreType, StringComparison.OrdinalIgnoreCase))
            {
                problems.Add($"{table}.{column} 是 {property.GetColumnType()}，{dialect.DisplayName} 應為 {dialect.TimestampStoreType}");
            }
        }

        Assert.True(problems.Count == 0, string.Join(Environment.NewLine, problems));
    }

    [Theory]
    [MemberData(nameof(Engines))]
    public void Identifiers_FitTheLengthLimitOfTheDatabase(string engine)
    {
        var (_, model) = Load(engine);
        var limit = _identifierLimits[engine];
        var names = model.GetRelationalModel().Tables.SelectMany(table =>
            new[] { table.Name }
                .Concat(table.Columns.Select(column => column.Name))
                .Concat(table.Indexes.Select(index => index.Name))
                .Concat(table.ForeignKeyConstraints.Select(key => key.Name))
                .Concat(table.UniqueConstraints.Select(key => key.Name)));
        var tooLong = names.Where(name => name.Length > limit).Distinct().ToList();

        Assert.True(tooLong.Count == 0, $"超過 {limit} 字元：{string.Join("、", tooLong)}");
    }

    [Theory]
    [MemberData(nameof(Engines))]
    public void CreateScript_WritesCommentsAndSnakeCaseNames(string engine)
    {
        using var scope = Scope(engine);
        var script = scope.ServiceProvider.GetRequiredService<AppDbContext>().Database.GenerateCreateScript();

        Assert.Contains(_commentSyntax[engine], script, StringComparison.Ordinal);
        Assert.Contains("created_at", script, StringComparison.Ordinal);
        Assert.DoesNotContain("CreatedAt", script, StringComparison.Ordinal);
    }

    [Theory]
    [MemberData(nameof(Engines))]
    public void IndexedStrings_HaveAMaximumLength(string engine)
    {
        // SQL Server 不能替 nvarchar(max) 建索引，其他資料庫的長字串索引也有長度限制；有索引的字串欄位一律要設 HasMaxLength
        var (_, model) = Load(engine);
        var problems = model.GetEntityTypes()
            .SelectMany(entity => entity.GetIndexes().SelectMany(index => index.Properties).Concat(entity.GetKeys().SelectMany(key => key.Properties)))
            .Where(property => property.ClrType == typeof(string) && property.GetMaxLength() is null)
            .Select(property => $"{property.DeclaringType.GetTableName()}.{property.GetColumnName()}")
            .Distinct()
            .ToList();

        Assert.True(problems.Count == 0, $"有索引的字串欄位缺少 HasMaxLength：{string.Join("、", problems)}");
    }

    [Theory]
    [MemberData(nameof(Engines))]
    public void ConnectionString_IsBuiltFromSeparateSettings(string engine)
    {
        var dialect = DatabaseDialects.Available.Single(item => item.Engine == engine);
        var configuration = Configuration(engine, connectionString: null);

        var connectionString = DatabaseDialects.ConnectionString(configuration, dialect);

        Assert.Contains("db.internal", connectionString, StringComparison.Ordinal);
        Assert.Contains("acme_app", connectionString, StringComparison.Ordinal);
        Assert.Contains(dialect.DefaultPort.ToString(System.Globalization.CultureInfo.InvariantCulture), connectionString, StringComparison.Ordinal);
        Assert.False(dialect.IsUniqueViolation(new InvalidOperationException("不是資料庫錯誤")));
    }

    [Fact]
    public void MissingSettings_AreReportedWithoutSecrets()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Database:Password"] = "top-secret" }).Build();

        var error = Assert.Throws<InvalidOperationException>(() => DatabaseDialects.EnsureConfigured(configuration));

        Assert.Contains("Database__Host", error.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("top-secret", error.Message, StringComparison.Ordinal);
    }

    /// <summary>以指定資料庫建立模型（含註解等設計時資訊）。</summary>
    /// <param name="engine">資料庫代號。</param>
    /// <returns>資料庫實作與設計時模型。</returns>
    private static (IDatabaseDialect Dialect, IModel Model) Load(string engine)
    {
        using var scope = Scope(engine);
        var context = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        return (DatabaseDialects.Available.Single(item => item.Engine == engine), context.GetService<IDesignTimeModel>().Model);
    }

    /// <summary>以正式的註冊流程（AddDatabase）建立服務，只把資料庫指定成要檢查的那一種。</summary>
    /// <param name="engine">資料庫代號。</param>
    /// <returns>服務範圍；呼叫端負責釋放。</returns>
    private static IServiceScope Scope(string engine)
    {
        var configuration = Configuration(engine, connectionString: null);
        var services = new ServiceCollection();
        services.AddSingleton<IConfiguration>(configuration);
        services.AddLogging();
        services.AddSingleton(TimeProvider.System);
        services.AddDatabase(configuration);
        return services.BuildServiceProvider().CreateScope();
    }

    /// <summary>分開設定的連線資訊（不會真的連線）。</summary>
    /// <param name="engine">資料庫代號。</param>
    /// <param name="connectionString">要直接使用的連線字串；null 代表用分開的設定組成。</param>
    /// <returns>設定。</returns>
    private static IConfiguration Configuration(string engine, string? connectionString) =>
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Database:Engine"] = engine,
            ["Database:Host"] = "db.internal",
            ["Database:Name"] = "acme",
            ["Database:User"] = "acme_app",
            ["Database:Password"] = "not-a-real-password",
            ["ConnectionStrings:Default"] = connectionString,
        }).Build();

    /// <summary>列出模型中所有資料表的欄位。</summary>
    /// <param name="model">設計時模型。</param>
    /// <returns>表名、欄位名與屬性。</returns>
    private static IEnumerable<(string Table, string Column, IProperty Property)> Columns(IModel model)
    {
        foreach (var entity in model.GetEntityTypes())
        {
            if (entity.GetTableName() is not { } table)
            {
                continue;
            }

            var store = StoreObjectIdentifier.Table(table, entity.GetSchema());
            foreach (var property in entity.GetProperties())
            {
                if (property.GetColumnName(store) is { } column)
                {
                    yield return (table, column, property);
                }
            }
        }
    }
}

using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.Extensions.DependencyInjection;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Tests.Infrastructure;

/// <summary>
/// 依專案規範檢查資料庫模型：所有資料表與欄位遵守共同命名（snake_case、_at 或 _until、_date、is_、_id、資料庫註解、列舉存字串），
/// 以及 <c>.studio/conventions.json</c> 中所選能力的標準資料表（表名、欄位、型別、可否為空、唯一鍵）。
/// 某項能力只要建立了其中一張標準資料表，就視為已實作，該能力的其他標準資料表也必須一起符合規格。
/// 本檔為規範固定檔，修改需由負責人重新執行 studio lock。
/// </summary>
public sealed partial class DataModelConventionTests
{
    /// <summary>規範檔相對於專案根目錄的位置。</summary>
    private const string ConventionsPath = ".studio/conventions.json";

    /// <summary>每張資料表都要有的時間欄位。</summary>
    private static readonly string[] _requiredTimestamps = ["created_at", "updated_at"];

    [Fact]
    public void TablesAndColumns_FollowNamingRules()
    {
        var problems = NamingProblems(LoadModel());

        Assert.True(problems.Count == 0, Describe(problems));
    }

    [Fact]
    public void StandardTables_MatchSelectedCapabilities()
    {
        var problems = StandardTableProblems(LoadModel(), LoadSpecifications());

        Assert.True(problems.Count == 0, Describe(problems));
    }

    [Fact]
    public void SnakeCase_ConvertsPascalCaseAndAcronyms()
    {
        Assert.Equal("auth_version", SnakeCaseNamingConvention.ToSnakeCase("AuthVersion"));
        Assert.Equal("qr_code", SnakeCaseNamingConvention.ToSnakeCase("QRCode"));
        Assert.Equal("pk_users", SnakeCaseNamingConvention.ToSnakeCase("PK_users"));
        Assert.Equal("ix_refresh_tokens_token_hash", SnakeCaseNamingConvention.ToSnakeCase("IX_refresh_tokens_TokenHash"));
        Assert.Equal("line2_total", SnakeCaseNamingConvention.ToSnakeCase("Line2Total"));
        Assert.Equal("already_snake", SnakeCaseNamingConvention.ToSnakeCase("already_snake"));
    }

    /// <summary>
    /// 取得正式環境使用的模型（含資料庫註解等設計時資訊）；資料庫換成 SQLite 不影響表名、欄位名與型別。
    /// </summary>
    /// <returns>設計時模型。</returns>
    private static IModel LoadModel()
    {
        using var factory = new ApiFactory();
        using var scope = factory.Services.CreateScope();
        return scope.ServiceProvider.GetRequiredService<AppDbContext>().GetService<IDesignTimeModel>().Model;
    }

    /// <summary>
    /// 從專案根目錄的規範檔讀出所選能力的標準資料表。
    /// </summary>
    /// <returns>標準資料表；沒有勾選附資料表的能力時為空。</returns>
    private static List<TableSpec> LoadSpecifications()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, ConventionsPath)))
        {
            directory = directory.Parent;
        }

        var root = directory?.FullName ?? throw new InvalidOperationException($"找不到 {ConventionsPath}，無法檢查標準資料表");
        using var document = JsonDocument.Parse(File.ReadAllText(Path.Combine(root, ConventionsPath)));
        var specifications = new List<TableSpec>();
        if (!document.RootElement.TryGetProperty("guidelines", out var guidelines))
        {
            return specifications;
        }

        foreach (var guideline in guidelines.EnumerateArray())
        {
            if (!guideline.TryGetProperty("dataModel", out var tables))
            {
                continue;
            }

            var capability = guideline.GetProperty("id").GetString()!;
            foreach (var table in tables.EnumerateArray())
            {
                var columns = table.GetProperty("columns").EnumerateArray()
                    .Select(column => new ColumnSpec(
                        column.GetProperty("name").GetString()!,
                        column.GetProperty("type").GetString()!,
                        column.TryGetProperty("nullable", out var nullable) && nullable.GetBoolean()))
                    .ToList();
                var unique = table.TryGetProperty("unique", out var keys)
                    ? keys.EnumerateArray().Select(set => set.EnumerateArray().Select(key => key.GetString()!).ToList()).ToList()
                    : [];
                specifications.Add(new TableSpec(
                    capability,
                    table.GetProperty("name").GetString()!,
                    table.TryGetProperty("extend", out var extend) && extend.GetBoolean(),
                    columns,
                    unique));
            }
        }

        return specifications;
    }

    /// <summary>
    /// 檢查共同命名規範；每個問題一行，說明哪張表、哪個欄位、違反什麼。
    /// </summary>
    /// <param name="model">設計時模型。</param>
    /// <returns>問題清單。</returns>
    private static List<string> NamingProblems(IModel model)
    {
        var problems = new List<string>();
        foreach (var entityType in model.GetEntityTypes())
        {
            if (entityType.GetTableName() is not { } table)
            {
                continue;
            }

            var store = StoreObjectIdentifier.Table(table, entityType.GetSchema());
            if (!SnakeCase().IsMatch(table))
            {
                problems.Add($"資料表 {table} 須為 snake_case");
            }

            if (entityType.FindOwnership() is null && entityType.BaseType is null && string.IsNullOrWhiteSpace(entityType.GetComment()))
            {
                problems.Add($"資料表 {table} 缺少資料庫註解（HasComment）");
            }

            if (entityType.FindOwnership() is null && entityType.BaseType is null)
            {
                var columns = entityType.GetProperties().Select(property => property.GetColumnName(store)).ToHashSet(StringComparer.Ordinal);
                foreach (var required in _requiredTimestamps.Where(required => !columns.Contains(required)))
                {
                    problems.Add($"資料表 {table} 缺少 {required}（每張表都要有建立與最後更新時間，Entity 實作 IHasTimestamps）");
                }
            }

            var foreignKeyProperties = entityType.GetForeignKeys().SelectMany(foreignKey => foreignKey.Properties).ToHashSet();
            foreach (var property in entityType.GetDeclaredProperties())
            {
                if (property.GetColumnName(store) is not { } column)
                {
                    continue;
                }

                var where = $"{table}.{column}";
                if (!SnakeCase().IsMatch(column))
                {
                    problems.Add($"欄位 {where} 須為 snake_case");
                }

                if (string.IsNullOrWhiteSpace(property.GetComment()))
                {
                    problems.Add($"欄位 {where} 缺少資料庫註解（HasComment）");
                }

                var type = Nullable.GetUnderlyingType(property.ClrType) ?? property.ClrType;
                if (type == typeof(bool) && !BooleanName().IsMatch(column))
                {
                    problems.Add($"布林欄位 {where} 須以 is_、has_ 或 can_ 開頭");
                }

                if ((type == typeof(DateTime) || type == typeof(DateTimeOffset)) && !TimeName().IsMatch(column))
                {
                    problems.Add($"時間欄位 {where} 須以 _at（截止時間可用 _until）結尾並存 UTC");
                }

                if ((type == typeof(DateTime) || type == typeof(DateTimeOffset)) && property.GetPrecision() != 6)
                {
                    problems.Add($"時間欄位 {where} 須為 DATETIME(6)（精確到微秒）");
                }

                if (column == "is_deleted")
                {
                    problems.Add($"欄位 {where}：軟刪除只用 deleted_at（NULL 代表未刪除），不用 is_deleted");
                }

                if (column == "deleted_at" && (type != typeof(DateTime) || !property.IsNullable))
                {
                    problems.Add($"欄位 {where} 須為可為空的時間（Entity 實作 ISoftDeletable）");
                }

                if (type == typeof(DateOnly) && !column.EndsWith("_date", StringComparison.Ordinal))
                {
                    problems.Add($"日期欄位 {where} 須以 _date 結尾");
                }

                if (foreignKeyProperties.Contains(property) && !column.EndsWith("_id", StringComparison.Ordinal))
                {
                    problems.Add($"外鍵欄位 {where} 須以 _id 結尾");
                }

                if (type.IsEnum)
                {
                    problems.AddRange(EnumProblems(property, type, where));
                }
            }
        }

        return problems;
    }

    /// <summary>
    /// 列舉必須存成 snake_case 字串，而不是數字或列舉原名。
    /// </summary>
    /// <param name="property">列舉屬性。</param>
    /// <param name="type">列舉型別。</param>
    /// <param name="where">表名與欄位名，用於訊息。</param>
    /// <returns>問題清單。</returns>
    private static IEnumerable<string> EnumProblems(IReadOnlyProperty property, Type type, string where)
    {
        var converter = property.GetValueConverter();
        if (converter is null || converter.ProviderClrType != typeof(string))
        {
            yield return $"列舉欄位 {where} 須以 SnakeCaseEnumConverter 存成字串";
            yield break;
        }

        foreach (var value in Enum.GetValues(type))
        {
            if (converter.ConvertToProvider(value) is not string text || !SnakeCase().IsMatch(text))
            {
                yield return $"列舉欄位 {where} 的值 {value} 須存成英文小寫 snake_case";
            }
        }
    }

    /// <summary>
    /// 檢查已實作的能力是否符合標準資料表；尚未建立任何一張標準資料表的能力視為尚未實作，不檢查。
    /// </summary>
    /// <param name="model">設計時模型。</param>
    /// <param name="specifications">標準資料表。</param>
    /// <returns>問題清單。</returns>
    private static List<string> StandardTableProblems(IModel model, List<TableSpec> specifications)
    {
        var tables = ReadTables(model);
        var problems = new List<string>();
        foreach (var capability in specifications.GroupBy(specification => specification.Capability))
        {
            if (!capability.Any(specification => !specification.Extend && tables.ContainsKey(specification.Name)))
            {
                continue;
            }

            foreach (var specification in capability)
            {
                if (!tables.TryGetValue(specification.Name, out var table))
                {
                    if (!specification.Extend)
                    {
                        problems.Add($"能力 {capability.Key} 已有部分標準資料表，缺少 {specification.Name}");
                    }

                    continue;
                }

                problems.AddRange(ColumnProblems(capability.Key, specification, table));
            }
        }

        return problems;
    }

    /// <summary>
    /// 比對一張表的必要欄位與唯一鍵。
    /// </summary>
    /// <param name="capability">能力代號，用於訊息。</param>
    /// <param name="specification">標準資料表。</param>
    /// <param name="table">模型中的資料表。</param>
    /// <returns>問題清單。</returns>
    private static IEnumerable<string> ColumnProblems(string capability, TableSpec specification, TableInfo table)
    {
        foreach (var column in specification.Columns)
        {
            var where = $"{specification.Name}.{column.Name}（{capability}）";
            if (!table.Columns.TryGetValue(column.Name, out var actual))
            {
                yield return $"缺少標準欄位 {where}";
                continue;
            }

            var expected = column.Type == "json" ? "string" : column.Type;
            if (actual.Type != expected)
            {
                yield return $"標準欄位 {where} 型別應為 {column.Type}，目前是 {actual.Type ?? "不支援的型別"}";
            }

            if (actual.Nullable != column.Nullable)
            {
                yield return $"標準欄位 {where} {(column.Nullable ? "應可為空" : "不可為空")}";
            }
        }

        foreach (var keys in specification.Unique)
        {
            if (!table.UniqueKeys.Contains(UniqueKey(keys)))
            {
                yield return $"資料表 {specification.Name}（{capability}）缺少唯一鍵 ({string.Join(", ", keys)})";
            }
        }
    }

    /// <summary>
    /// 把模型整理成「表名 → 欄位與唯一鍵」，同一張表由多個 Entity 共用時合併。
    /// </summary>
    /// <param name="model">設計時模型。</param>
    /// <returns>資料表資訊。</returns>
    private static Dictionary<string, TableInfo> ReadTables(IModel model)
    {
        var tables = new Dictionary<string, TableInfo>(StringComparer.Ordinal);
        foreach (var entityType in model.GetEntityTypes())
        {
            if (entityType.GetTableName() is not { } name)
            {
                continue;
            }

            var store = StoreObjectIdentifier.Table(name, entityType.GetSchema());
            if (!tables.TryGetValue(name, out var table))
            {
                table = new TableInfo(new Dictionary<string, ColumnInfo>(StringComparer.Ordinal), new HashSet<string>(StringComparer.Ordinal));
                tables[name] = table;
            }

            foreach (var property in entityType.GetProperties())
            {
                if (property.GetColumnName(store) is { } column)
                {
                    var provider = property.GetValueConverter()?.ProviderClrType ?? property.ClrType;
                    table.Columns[column] = new ColumnInfo(TypeFamily(Nullable.GetUnderlyingType(provider) ?? provider), property.IsNullable);
                }
            }

            var uniqueSets = entityType.GetKeys().Select(key => key.Properties)
                .Concat(entityType.GetIndexes().Where(index => index.IsUnique).Select(index => index.Properties));
            foreach (var properties in uniqueSets)
            {
                table.UniqueKeys.Add(UniqueKey(properties.Select(property => property.GetColumnName(store) ?? property.Name)));
            }
        }

        return tables;
    }

    /// <summary>
    /// 把 C# 型別對應到規範中與語言無關的欄位型別。
    /// </summary>
    /// <param name="type">實際存進資料庫的 CLR 型別。</param>
    /// <returns>欄位型別；不在規範內的型別為 null。</returns>
    private static string? TypeFamily(Type type) => type switch
    {
        _ when type == typeof(long) => "bigint",
        _ when type == typeof(int) => "int",
        _ when type == typeof(string) => "string",
        _ when type == typeof(bool) => "bool",
        _ when type == typeof(DateTime) || type == typeof(DateTimeOffset) => "datetime",
        _ when type == typeof(DateOnly) => "date",
        _ when type == typeof(TimeOnly) => "time",
        _ when type == typeof(decimal) => "decimal",
        _ when type == typeof(Guid) => "uuid",
        _ => null,
    };

    /// <summary>唯一鍵不分欄位順序比較。</summary>
    private static string UniqueKey(IEnumerable<string> columns) => string.Join(',', columns.Order(StringComparer.Ordinal));

    /// <summary>失敗訊息：每個問題一行。</summary>
    private static string Describe(List<string> problems) => "資料庫模型不符合規範：\n" + string.Join('\n', problems);

    [GeneratedRegex("^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$")]
    private static partial Regex SnakeCase();

    [GeneratedRegex("^(?:is|has|can)_")]
    private static partial Regex BooleanName();

    [GeneratedRegex("_(?:at|until)$")]
    private static partial Regex TimeName();

    /// <summary>標準欄位：名稱、規範型別與是否可為空。</summary>
    private sealed record ColumnSpec(string Name, string Type, bool Nullable);

    /// <summary>標準資料表：所屬能力、表名、是否為補欄位、必要欄位與唯一鍵。</summary>
    private sealed record TableSpec(string Capability, string Name, bool Extend, List<ColumnSpec> Columns, List<List<string>> Unique);

    /// <summary>模型中的欄位：規範型別（不支援時為 null）與是否可為空。</summary>
    private sealed record ColumnInfo(string? Type, bool Nullable);

    /// <summary>模型中的資料表：欄位與唯一鍵（欄位名排序後以逗號串接）。</summary>
    private sealed record TableInfo(Dictionary<string, ColumnInfo> Columns, HashSet<string> UniqueKeys);
}

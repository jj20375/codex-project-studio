using Microsoft.EntityFrameworkCore;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 找出專案使用的資料庫並組出連線字串。專案只會有一個 <see cref="IDatabaseDialect"/> 實作（建案時選的資料庫），
/// 範本發布前的完整試建會同時帶入所有實作，此時以 Database:Engine 指定；錯誤訊息不含連線字串或密碼。
/// </summary>
public static class DatabaseDialects
{
    /// <summary>沒有完整連線字串時必須提供的分項設定（Database:Host 等）；Port 可省略，採資料庫的預設 port。</summary>
    private static readonly string[] _requiredSettings = ["Host", "Name", "User", "Password"];

    /// <summary>專案內所有資料庫實作，依型別名稱排序。</summary>
    public static IReadOnlyList<IDatabaseDialect> Available { get; } = AppTypes.Discover<IDatabaseDialect>();

    /// <summary>
    /// 取得目前使用的資料庫：有設定 Database:Engine 時依它選擇，否則使用專案內唯一的實作。
    /// </summary>
    /// <param name="configuration">應用程式設定。</param>
    /// <returns>資料庫實作。</returns>
    /// <exception cref="InvalidOperationException">指定的資料庫不存在、專案沒有任何實作，或有多個實作卻沒有指定時。</exception>
    public static IDatabaseDialect Resolve(IConfiguration configuration)
    {
        var supported = string.Join("、", Available.Select(dialect => dialect.Engine));
        var engine = configuration["Database:Engine"];
        if (!string.IsNullOrWhiteSpace(engine))
        {
            return Available.SingleOrDefault(dialect => string.Equals(dialect.Engine, engine.Trim(), StringComparison.OrdinalIgnoreCase))
                ?? throw new InvalidOperationException($"Database:Engine「{engine}」不是這個專案支援的資料庫（{(supported.Length > 0 ? supported : "無")}）");
        }

        return Available.Count switch
        {
            1 => Available[0],
            0 => throw new InvalidOperationException("專案沒有資料庫實作（Infrastructure/Persistence/Dialects/），請確認建案時選擇的資料庫"),
            _ => throw new InvalidOperationException($"專案同時含有多種資料庫實作（{supported}），請以 Database__Engine 指定使用哪一種"),
        };
    }

    /// <summary>
    /// 確認連線設定存在：ConnectionStrings:Default，或 Database:Host、Name、User、Password 四項都有值。啟動時呼叫，缺少時立即失敗。
    /// </summary>
    /// <param name="configuration">應用程式設定。</param>
    /// <exception cref="InvalidOperationException">兩種設定都不完整時。</exception>
    public static void EnsureConfigured(IConfiguration configuration)
    {
        if (!string.IsNullOrWhiteSpace(configuration.GetConnectionString("Default")))
        {
            return;
        }

        var missing = _requiredSettings.Where(key => string.IsNullOrWhiteSpace(configuration[$"Database:{key}"])).ToList();
        if (missing.Count > 0)
        {
            throw new InvalidOperationException(
                $"缺少資料庫連線設定：{string.Join("、", missing.Select(key => $"Database__{key}"))}。請在 .env.development-api.local（部署時為 deploy/.env.<環境>）設定，範例見 .env.development-api.local.example");
        }
    }

    /// <summary>
    /// 取得連線字串：有 ConnectionStrings:Default 時直接使用，否則以 Database:* 分開的設定由資料庫實作組成。
    /// </summary>
    /// <param name="configuration">應用程式設定。</param>
    /// <param name="dialect">使用的資料庫。</param>
    /// <returns>連線字串。</returns>
    /// <exception cref="InvalidOperationException">設定不完整或 port 格式錯誤時。</exception>
    public static string ConnectionString(IConfiguration configuration, IDatabaseDialect dialect)
    {
        ArgumentNullException.ThrowIfNull(dialect);
        var connectionString = configuration.GetConnectionString("Default");
        if (!string.IsNullOrWhiteSpace(connectionString))
        {
            return connectionString;
        }

        EnsureConfigured(configuration);
        var portText = configuration["Database:Port"];
        var port = dialect.DefaultPort;
        if (!string.IsNullOrWhiteSpace(portText) && (!int.TryParse(portText, out port) || port is < 1 or > 65535))
        {
            throw new InvalidOperationException("Database:Port 必須是 1 到 65535 的數字");
        }

        return dialect.BuildConnectionString(new DatabaseEndpoint(
            configuration["Database:Host"]!, port, configuration["Database:Name"]!, configuration["Database:User"]!, configuration["Database:Password"]!));
    }

    /// <summary>
    /// 判斷儲存失敗是否因為唯一鍵衝突；不必知道目前是哪一種資料庫，各實作只認得自己 provider 的例外。
    /// </summary>
    /// <param name="error">SaveChanges 拋出的例外。</param>
    /// <returns>是唯一鍵衝突時為 true。</returns>
    public static bool IsUniqueViolation(DbUpdateException error) =>
        error?.InnerException is { } inner && Available.Any(dialect => dialect.IsUniqueViolation(inner));
}

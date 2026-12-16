using Microsoft.EntityFrameworkCore;
using MySqlConnector;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence.Dialects;

/// <summary>
/// MariaDB（Pomelo provider）：時間點為 DATETIME(6) 存 UTC，註解以 COMMENT 寫進資料表與欄位，字元集 utf8mb4。
/// 指定伺服器版本而不自動偵測，啟動與產生 migration 時不需要先連上資料庫。
/// </summary>
public sealed class MariaDbDialect : IDatabaseDialect
{
    /// <summary>沒有設定 Database:ServerVersion 時使用的版本，與部署用的共用 MariaDB 映像（mariadb:11.4）一致。</summary>
    private const string DefaultServerVersion = "11.4.0";

    /// <inheritdoc />
    public string Engine => "mariadb";

    /// <inheritdoc />
    public string DisplayName => "MariaDB";

    /// <inheritdoc />
    public string TimestampStoreType => "datetime(6)";

    /// <inheritdoc />
    public int DefaultPort => 3306;

    /// <inheritdoc />
    public string BuildConnectionString(DatabaseEndpoint endpoint)
    {
        ArgumentNullException.ThrowIfNull(endpoint);
        return new MySqlConnectionStringBuilder
        {
            Server = endpoint.Host,
            Port = (uint)endpoint.Port,
            Database = endpoint.Name,
            UserID = endpoint.User,
            Password = endpoint.Password,
        }.ConnectionString;
    }

    /// <inheritdoc />
    public void Configure(DbContextOptionsBuilder options, string connectionString, IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        var text = configuration["Database:ServerVersion"];
        if (!Version.TryParse(string.IsNullOrWhiteSpace(text) ? DefaultServerVersion : text, out var version))
        {
            throw new InvalidOperationException("Database:ServerVersion 必須是版本號，例如 11.4.0");
        }

        options.UseMySql(connectionString, new MariaDbServerVersion(version));
    }

    /// <inheritdoc />
    public bool IsUniqueViolation(Exception exception) => exception is MySqlException { ErrorCode: MySqlErrorCode.DuplicateKeyEntry };
}

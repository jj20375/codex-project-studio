using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence.Dialects;

/// <summary>
/// PostgreSQL（Npgsql provider）：時間點為 timestamp(6) with time zone（timestamptz），寫入的值一律是 UTC；
/// 註解由 EF Core 產生 COMMENT ON TABLE／COLUMN。PostgreSQL 的字串比較區分大小寫，關鍵字搜尋要把欄位與關鍵字都轉小寫再比對。
/// </summary>
public sealed class PostgreSqlDialect : IDatabaseDialect
{
    /// <inheritdoc />
    public string Engine => "postgresql";

    /// <inheritdoc />
    public string DisplayName => "PostgreSQL";

    /// <inheritdoc />
    public string TimestampStoreType => "timestamp(6) with time zone";

    /// <inheritdoc />
    public int DefaultPort => 5432;

    /// <inheritdoc />
    public string BuildConnectionString(DatabaseEndpoint endpoint)
    {
        ArgumentNullException.ThrowIfNull(endpoint);
        return new NpgsqlConnectionStringBuilder
        {
            Host = endpoint.Host,
            Port = endpoint.Port,
            Database = endpoint.Name,
            Username = endpoint.User,
            Password = endpoint.Password,
        }.ConnectionString;
    }

    /// <inheritdoc />
    public void Configure(DbContextOptionsBuilder options, string connectionString, IConfiguration configuration) =>
        options.UseNpgsql(connectionString);

    /// <inheritdoc />
    public bool IsUniqueViolation(Exception exception) => exception is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation };
}

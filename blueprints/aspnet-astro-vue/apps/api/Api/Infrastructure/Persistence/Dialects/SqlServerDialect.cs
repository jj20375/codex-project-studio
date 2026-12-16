using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence.Dialects;

/// <summary>
/// SQL Server（Microsoft.Data.SqlClient provider）：時間點為 datetime2(6) 存 UTC，字串為 nvarchar（Unicode），
/// 註解由 EF Core 以 sp_addextendedproperty（MS_Description）寫入。唯一索引含可為空的欄位時，EF Core 會自動加上 IS NOT NULL 篩選，
/// 與 MariaDB、PostgreSQL「多個 NULL 不算重複」的行為一致。
/// </summary>
public sealed class SqlServerDialect : IDatabaseDialect
{
    /// <summary>SQL Server 唯一索引（2601）與唯一條件約束（2627）衝突的錯誤代碼。</summary>
    private static readonly int[] _uniqueViolationNumbers = [2601, 2627];

    /// <inheritdoc />
    public string Engine => "sqlserver";

    /// <inheritdoc />
    public string DisplayName => "SQL Server";

    /// <inheritdoc />
    public string TimestampStoreType => "datetime2(6)";

    /// <inheritdoc />
    public int DefaultPort => 1433;

    /// <inheritdoc />
    public string BuildConnectionString(DatabaseEndpoint endpoint)
    {
        ArgumentNullException.ThrowIfNull(endpoint);
        return new SqlConnectionStringBuilder
        {
            DataSource = $"{endpoint.Host},{endpoint.Port}",
            InitialCatalog = endpoint.Name,
            UserID = endpoint.User,
            Password = endpoint.Password,
            // 連線一律加密；共用 SQL Server 容器使用自簽憑證，只在 compose 內網連線，所以信任伺服器憑證。
            // 改連有正式憑證的外部 SQL Server 時，以 ConnectionStrings__Default 指定 TrustServerCertificate=False。
            Encrypt = SqlConnectionEncryptOption.Mandatory,
            TrustServerCertificate = true,
        }.ConnectionString;
    }

    /// <inheritdoc />
    public void Configure(DbContextOptionsBuilder options, string connectionString, IConfiguration configuration) =>
        options.UseSqlServer(connectionString);

    /// <inheritdoc />
    public bool IsUniqueViolation(Exception exception) => exception is SqlException sqlException && _uniqueViolationNumbers.Contains(sqlException.Number);
}

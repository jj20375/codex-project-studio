using Microsoft.EntityFrameworkCore;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 一種資料庫（MariaDB、PostgreSQL、SQL Server）的差異集中在這裡：EF Core provider、連線字串格式、時間欄位型別與唯一鍵衝突的判斷。
/// 建案時選的資料庫只會帶入一個實作（Infrastructure/Persistence/Dialects/），其餘程式（命名、註解、稽核欄位、軟刪除、ProblemDetails）不分資料庫。
/// </summary>
public interface IDatabaseDialect
{
    /// <summary>資料庫代號：mariadb、postgresql 或 sqlserver；與部署設定 deploy/modules/db-*.conf 的 DB_ENGINE、設定 Database:Engine 相同。</summary>
    string Engine { get; }

    /// <summary>給人看的資料庫名稱，用在錯誤訊息。</summary>
    string DisplayName { get; }

    /// <summary>時間點欄位（DateTime、DateTimeOffset）在這個資料庫的型別：6 位小數、存 UTC；資料模型測試以它確認 migration 會建出正確型別。</summary>
    string TimestampStoreType { get; }

    /// <summary>沒有設定 Database:Port 時連線的 port。</summary>
    int DefaultPort { get; }

    /// <summary>
    /// 以分開的連線設定組出這個資料庫的連線字串；由 provider 的 ConnectionStringBuilder 組成，密碼含特殊字元也不會破壞格式。
    /// </summary>
    /// <param name="endpoint">主機、port、資料庫名稱與帳號密碼。</param>
    /// <returns>連線字串。</returns>
    string BuildConnectionString(DatabaseEndpoint endpoint);

    /// <summary>
    /// 在 DbContext 選項套用這個資料庫的 EF Core provider。
    /// </summary>
    /// <param name="options">DbContext 選項。</param>
    /// <param name="connectionString">連線字串。</param>
    /// <param name="configuration">應用程式設定，讀取資料庫專屬的選項（例如 MariaDB 的 Database:ServerVersion）。</param>
    void Configure(DbContextOptionsBuilder options, string connectionString, IConfiguration configuration);

    /// <summary>
    /// 判斷儲存失敗是否因為唯一鍵（含唯一索引）衝突；Repository 以此把「同時新增同一筆」轉成可預期的結果，不當成系統錯誤。
    /// </summary>
    /// <param name="exception">DbUpdateException 的內部例外（provider 的例外型別）。</param>
    /// <returns>是唯一鍵衝突時為 true。</returns>
    bool IsUniqueViolation(Exception exception);
}

/// <summary>
/// 分開的資料庫連線設定（Database:Host、Port、Name、User、Password）；部署時由 deploy/compose.yaml 依共用資料庫帶入。
/// </summary>
/// <param name="Host">主機或 container 名稱。</param>
/// <param name="Port">port。</param>
/// <param name="Name">資料庫名稱。</param>
/// <param name="User">應用程式帳號，只授權本專案的資料庫。</param>
/// <param name="Password">帳號密碼；只來自環境變數，不寫在設定檔。</param>
public sealed record DatabaseEndpoint(string Host, int Port, string Name, string User, string Password);

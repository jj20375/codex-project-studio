using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 全系統共用的 EF Core 資料庫內容；各模組的資料表在此註冊，查詢與寫入由各模組的 Repository 負責。
/// Entity 以相對命名空間（Modules.&lt;功能&gt;.Data）書寫，不靠 using，插入時才不會打亂 using 排序。
/// </summary>
/// <param name="options">由 DI 提供的連線與提供者設定。</param>
/// <param name="currentTenant">目前的租戶；啟用多組織時，查詢過濾器以它限制資料範圍。</param>
public sealed class AppDbContext(DbContextOptions<AppDbContext> options, ICurrentTenant currentTenant) : DbContext(options)
{
    /// <summary>員工帳號資料表。</summary>
    public DbSet<Modules.Accounts.Data.UserEntity> Users => Set<Modules.Accounts.Data.UserEntity>();

    /// <summary>refresh token 資料表（只存雜湊）。</summary>
    public DbSet<Modules.Accounts.Data.RefreshTokenEntity> RefreshTokens => Set<Modules.Accounts.Data.RefreshTokenEntity>();

    /// <summary>角色資料表。</summary>
    public DbSet<Modules.Access.Data.RoleEntity> Roles => Set<Modules.Access.Data.RoleEntity>();

    /// <summary>角色擁有的功能權限。</summary>
    public DbSet<Modules.Access.Data.RolePermissionEntity> RolePermissions => Set<Modules.Access.Data.RolePermissionEntity>();

    /// <summary>個人加權與禁止。</summary>
    public DbSet<Modules.Access.Data.UserGrantEntity> UserGrants => Set<Modules.Access.Data.UserGrantEntity>();

    /// <summary>稽核紀錄（只新增）。</summary>
    public DbSet<Modules.Audit.Data.AuditLogEntity> AuditLogs => Set<Modules.Audit.Data.AuditLogEntity>();

    // studio:db-sets

    /// <summary>目前的租戶；查詢過濾器引用這個屬性，每次查詢讀到的是執行當下這個請求的租戶。</summary>
    public long? CurrentTenantId => currentTenant.TenantId;

    /// <inheritdoc />
    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        ArgumentNullException.ThrowIfNull(configurationBuilder);

        // 資料庫名稱一律 snake_case；正式環境、migration 與測試都經過這裡，三者的表名與欄位名一致
        configurationBuilder.Conventions.Add(_ => new SnakeCaseNamingConvention());
        // 時間點一律以 6 位小數存 UTC（MariaDB DATETIME(6)、PostgreSQL timestamptz(6)、SQL Server datetime2(6)，由資料庫實作決定型別）；
        // 讀回時標成 UTC，序列化成 JSON 才會帶 Z，前端不會誤當成本地時間
        configurationBuilder.Properties<DateTime>().HavePrecision(6).HaveConversion<UtcDateTimeConverter>();
        configurationBuilder.Properties<DateTimeOffset>().HavePrecision(6).HaveConversion<UtcDateTimeOffsetConverter>();
    }

    /// <inheritdoc />
    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        // 各模組的 Entity 設定（IEntityTypeConfiguration）與 DbContext 放在同一個組件，集中套用
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(AppDbContext).Assembly);
        // 勾選的能力對整個模型的擴充（例如多組織的 tenant_id）在各表設定完成後套用
        foreach (var contributor in AppTypes.Discover<IModelContributor>())
        {
            contributor.Apply(modelBuilder, this);
        }
    }
}

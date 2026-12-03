using Microsoft.EntityFrameworkCore;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 全系統共用的 EF Core 資料庫內容；各模組的資料表在此註冊，查詢與寫入由各模組的 Repository 負責。
/// Entity 以相對命名空間（Modules.&lt;功能&gt;.Data）書寫，不靠 using，插入時才不會打亂 using 排序。
/// </summary>
/// <param name="options">由 DI 提供的連線與提供者設定。</param>
public sealed class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    /// <summary>員工帳號資料表。</summary>
    public DbSet<Modules.Accounts.Data.UserEntity> Users => Set<Modules.Accounts.Data.UserEntity>();

    /// <summary>refresh token 資料表（只存雜湊）。</summary>
    public DbSet<Modules.Accounts.Data.RefreshTokenEntity> RefreshTokens => Set<Modules.Accounts.Data.RefreshTokenEntity>();

    // studio:db-sets

    /// <inheritdoc />
    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        ArgumentNullException.ThrowIfNull(configurationBuilder);

        // 資料庫名稱一律 snake_case；正式環境、migration 與測試都經過這裡，三者的表名與欄位名一致
        configurationBuilder.Conventions.Add(_ => new SnakeCaseNamingConvention());
    }

    /// <inheritdoc />
    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        // 各模組的 Entity 設定（IEntityTypeConfiguration）與 DbContext 放在同一個組件，集中套用
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(AppDbContext).Assembly);
    }
}

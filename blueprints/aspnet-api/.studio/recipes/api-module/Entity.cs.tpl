using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.{{name.pascal}}.Data;

/// <summary>
/// {{name.pascal}} 資料表的對應類別；只在資料層使用，對外一律轉成契約。
/// 業務資料屬於租戶：啟用多組織能力時自動加上 tenant_id 與查詢過濾，未啟用時這個標記沒有作用。
/// 建立／更新時間與操作者由資料層在儲存時寫入（IHasTimestamps、IHasActors），Service 不手動設定；
/// 需要保留刪除紀錄時再實作 ISoftDeletable（deleted_at、deleted_by），不要加 is_deleted。
/// </summary>
[TenantScoped(TenantScope.Required)]
public sealed class {{name.pascal}}Entity : IHasTimestamps, IHasActors
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>名稱。</summary>
    public required string Name { get; set; }

    /// <inheritdoc />
    public DateTime CreatedAt { get; set; }

    /// <inheritdoc />
    public DateTime UpdatedAt { get; set; }

    /// <inheritdoc />
    public long? CreatedBy { get; set; }

    /// <inheritdoc />
    public long? UpdatedBy { get; set; }
}

/// <summary>
/// {{name.pascal}} 資料表設定：表名（snake_case 複數）、欄位長度與繁體中文資料庫註解；稽核欄位的註解由資料層統一補上。
/// </summary>
public sealed class {{name.pascal}}EntityConfiguration : IEntityTypeConfiguration<{{name.pascal}}Entity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<{{name.pascal}}Entity> builder)
    {
        builder.ToTable("{{param.table}}", table => table.HasComment("{{name.pascal}}"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.Name).HasMaxLength(100).HasComment("名稱");
    }
}

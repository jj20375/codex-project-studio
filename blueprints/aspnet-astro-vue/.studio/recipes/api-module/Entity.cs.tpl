using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.{{name.pascal}}.Data;

/// <summary>
/// {{name.pascal}} 資料表的對應類別；只在資料層使用，對外一律轉成契約。
/// 業務資料屬於租戶：啟用多組織能力時自動加上 tenant_id 與查詢過濾，未啟用時這個標記沒有作用。
/// </summary>
[TenantScoped(TenantScope.Required)]
public sealed class {{name.pascal}}Entity
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>名稱。</summary>
    public required string Name { get; set; }

    /// <summary>建立時間（UTC）。</summary>
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>
/// {{name.pascal}} 資料表設定：表名、欄位長度與資料庫註解。
/// </summary>
public sealed class {{name.pascal}}EntityConfiguration : IEntityTypeConfiguration<{{name.pascal}}Entity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<{{name.pascal}}Entity> builder)
    {
        builder.ToTable("{{name.snake}}", table => table.HasComment("{{name.pascal}}"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.Name).HasMaxLength(100).HasComment("名稱");
        builder.Property(entity => entity.CreatedAt).HasComment("建立時間（UTC）");
    }
}

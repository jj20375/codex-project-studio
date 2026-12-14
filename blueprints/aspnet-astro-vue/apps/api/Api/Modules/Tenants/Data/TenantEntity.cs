using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.Tenants.Data;

/// <summary>
/// 租戶（公司或組織）資料表的對應類別；平台層資料，本身不屬於任何租戶，只有平台管理員能維護。
/// </summary>
public sealed class TenantEntity : IHasTimestamps, IHasActors
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>租戶名稱，全系統唯一。</summary>
    public required string Name { get; set; }

    /// <summary>是否啟用；停用後該租戶的帳號不能登入，既有的登入在下一個請求失效。</summary>
    public bool IsActive { get; set; } = true;

    /// <summary>租戶可使用的權限上限（權限代號的 JSON 陣列）；null 代表不限制。</summary>
    public string? PermissionCeilingJson { get; set; }

    /// <summary>建立時間（UTC）。</summary>
    public DateTime CreatedAt { get; set; }

    /// <inheritdoc />
    public DateTime UpdatedAt { get; set; }

    /// <inheritdoc />
    public long? CreatedBy { get; set; }

    /// <inheritdoc />
    public long? UpdatedBy { get; set; }
}

/// <summary>
/// 租戶資料表設定。
/// </summary>
public sealed class TenantEntityConfiguration : IEntityTypeConfiguration<TenantEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<TenantEntity> builder)
    {
        builder.ToTable("tenants", table => table.HasComment("租戶（公司或組織），平台層資料"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.Name).HasMaxLength(100).HasComment("租戶名稱");
        builder.HasIndex(entity => entity.Name).IsUnique();
        builder.Property(entity => entity.IsActive).HasComment("是否啟用；停用後該租戶的帳號不能登入");
        builder.Property(entity => entity.PermissionCeilingJson).HasComment("租戶可使用的權限上限（權限代號清單）；為空代表不限制");
        builder.Property(entity => entity.CreatedAt).HasComment("建立時間（UTC）");
    }
}

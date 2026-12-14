using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.Departments.Data;

/// <summary>
/// 部門樹（例如區域、門市）的一個節點；供 department 與 department_tree 資料範圍使用。
/// </summary>
[TenantScoped(TenantScope.Required)]
public sealed class DepartmentEntity : IHasTimestamps, IHasActors
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>上層部門；最上層為 null。</summary>
    public long? ParentId { get; set; }

    /// <summary>部門類型代號（例如 region、store），值由專案定義。</summary>
    public required string Type { get; set; }

    /// <summary>部門名稱，同一上層內不可重複。</summary>
    public required string Name { get; set; }

    /// <summary>是否啟用；停用的部門保留在樹上，既有資料仍依它計算範圍，但不能再指派新帳號。</summary>
    public bool IsActive { get; set; } = true;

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
/// 部門資料表設定。
/// </summary>
public sealed class DepartmentEntityConfiguration : IEntityTypeConfiguration<DepartmentEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<DepartmentEntity> builder)
    {
        builder.ToTable("departments", table => table.HasComment("部門樹（例如區域、門市）"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.ParentId).HasComment("上層部門；最上層為空");
        builder.HasOne<DepartmentEntity>().WithMany().HasForeignKey(entity => entity.ParentId).OnDelete(DeleteBehavior.Restrict);
        builder.Property(entity => entity.Type).HasMaxLength(50).HasComment("部門類型代號（例如 region、store），值由專案定義");
        builder.Property(entity => entity.Name).HasMaxLength(100).HasComment("部門名稱，同一上層內不可重複");
        builder.HasIndex(entity => new { entity.ParentId, entity.Name }).IsUnique();
        builder.Property(entity => entity.IsActive).HasComment("是否啟用");
        builder.Property(entity => entity.CreatedAt).HasComment("建立時間（UTC）");
    }
}

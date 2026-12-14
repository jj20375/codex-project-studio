using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.Access.Data;

/// <summary>
/// 角色擁有的一個功能權限。
/// </summary>
[TenantScoped(TenantScope.Required)]
public sealed class RolePermissionEntity : IHasTimestamps
{
    /// <summary>所屬角色。</summary>
    public long RoleId { get; set; }

    /// <summary>權限代號，格式為「資源.操作」，須在權限目錄內。</summary>
    public required string PermissionCode { get; set; }

    /// <inheritdoc />
    public DateTime CreatedAt { get; set; }

    /// <inheritdoc />
    public DateTime UpdatedAt { get; set; }
}

/// <summary>
/// 角色權限資料表設定：角色與權限代號組成主鍵，刪除角色時一併刪除。
/// </summary>
public sealed class RolePermissionEntityConfiguration : IEntityTypeConfiguration<RolePermissionEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<RolePermissionEntity> builder)
    {
        builder.ToTable("role_permissions", table => table.HasComment("角色擁有的功能權限"));
        builder.HasKey(entity => new { entity.RoleId, entity.PermissionCode });
        builder.Property(entity => entity.RoleId).HasComment("所屬角色");
        builder.Property(entity => entity.PermissionCode).HasMaxLength(100).HasComment("權限代號，格式為「資源.操作」");
        builder.HasOne<RoleEntity>().WithMany().HasForeignKey(entity => entity.RoleId).OnDelete(DeleteBehavior.Cascade);
    }
}

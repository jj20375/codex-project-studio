using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.Access.Data;

/// <summary>
/// 角色資料表的對應類別。角色名稱與權限由各租戶的管理員維護；預設角色以 <see cref="SeedKey"/> 辨識。
/// </summary>
[TenantScoped(TenantScope.Required)]
public sealed class RoleEntity : IHasTimestamps, IHasActors
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>角色名稱，同一租戶內不可重複。</summary>
    public required string Name { get; set; }

    /// <summary>角色說明。</summary>
    public string? Description { get; set; }

    /// <summary>由預設角色產生時的代號（例如 admin）；自訂角色為 null。</summary>
    public string? SeedKey { get; set; }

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
/// 角色資料表設定。
/// </summary>
public sealed class RoleEntityConfiguration : IEntityTypeConfiguration<RoleEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<RoleEntity> builder)
    {
        builder.ToTable("roles", table => table.HasComment("角色"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.Name).HasMaxLength(100).HasComment("角色名稱");
        builder.HasIndex(entity => entity.Name).IsUnique();
        builder.Property(entity => entity.Description).HasMaxLength(500).HasComment("角色說明");
        builder.Property(entity => entity.SeedKey).HasMaxLength(50).HasComment("由預設角色產生時的代號；自訂角色為空");
        builder.Property(entity => entity.CreatedAt).HasComment("建立時間（UTC）");
    }
}

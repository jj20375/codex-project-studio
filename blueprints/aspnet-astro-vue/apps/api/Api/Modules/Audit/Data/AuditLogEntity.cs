using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.Audit.Data;

/// <summary>
/// 稽核紀錄資料表的對應類別；只能新增，不提供修改與刪除。啟用多組織時記錄所屬租戶，平台層操作為空。
/// </summary>
[TenantScoped(TenantScope.Optional)]
public sealed class AuditLogEntity : IHasTimestamps
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>操作者帳號；系統自動執行時為 null。</summary>
    public long? ActorUserId { get; set; }

    /// <summary>操作當下的操作者顯示名稱；之後改名也看得出當時是誰。</summary>
    public required string ActorName { get; set; }

    /// <summary>動作代號，格式為「資源.動作」。</summary>
    public required string Action { get; set; }

    /// <summary>目標資源類型。</summary>
    public required string TargetType { get; set; }

    /// <summary>目標資源識別碼。</summary>
    public string? TargetId { get; set; }

    /// <summary>給人看的異動摘要。</summary>
    public required string Summary { get; set; }

    /// <summary>變更前內容（JSON），不含秘密。</summary>
    public string? BeforeJson { get; set; }

    /// <summary>變更後內容（JSON），不含秘密。</summary>
    public string? AfterJson { get; set; }

    /// <summary>發生時間（UTC）。</summary>
    public DateTime CreatedAt { get; set; }

    /// <inheritdoc />
    public DateTime UpdatedAt { get; set; }
}

/// <summary>
/// 稽核紀錄資料表設定。
/// </summary>
public sealed class AuditLogEntityConfiguration : IEntityTypeConfiguration<AuditLogEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<AuditLogEntity> builder)
    {
        builder.ToTable("audit_logs", table => table.HasComment("稽核紀錄，只能新增"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.ActorUserId).HasComment("操作者帳號；系統自動執行時為空");
        builder.Property(entity => entity.ActorName).HasMaxLength(100).HasComment("操作當下的操作者顯示名稱");
        builder.Property(entity => entity.Action).HasMaxLength(100).HasComment("動作代號，格式為「資源.動作」");
        builder.Property(entity => entity.TargetType).HasMaxLength(50).HasComment("目標資源類型");
        builder.Property(entity => entity.TargetId).HasMaxLength(100).HasComment("目標資源識別碼");
        builder.Property(entity => entity.Summary).HasMaxLength(500).HasComment("給人看的異動摘要");
        builder.Property(entity => entity.BeforeJson).HasComment("變更前內容，不含秘密");
        builder.Property(entity => entity.AfterJson).HasComment("變更後內容，不含秘密");
        builder.Property(entity => entity.CreatedAt).HasComment("發生時間（UTC）");
        builder.HasIndex(entity => entity.CreatedAt);
    }
}

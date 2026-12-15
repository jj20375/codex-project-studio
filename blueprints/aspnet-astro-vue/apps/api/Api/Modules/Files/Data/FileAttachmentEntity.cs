using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.Files.Data;

/// <summary>
/// 檔案掛在哪一筆業務資料上（例如 quote 第 12 筆的附件）；能不能看、能不能上傳由該業務類型的 <see cref="IFileOwnerPolicy"/> 決定。
/// </summary>
[TenantScoped(TenantScope.Required)]
public sealed class FileAttachmentEntity : IHasTimestamps, IHasActors
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>檔案；一個檔案只屬於一筆業務資料。</summary>
    public long FileId { get; set; }

    /// <summary>業務資料類型代號（snake_case，例如 library、quote）。</summary>
    public required string OwnerType { get; set; }

    /// <summary>業務資料的識別碼；沒有對應資料的類型（例如 library）固定為 0。</summary>
    public long OwnerId { get; set; }

    /// <summary>分類代號（例如 contract、photo），由業務類型定義；沒有分類為 null。</summary>
    public string? Category { get; set; }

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
/// 附件關聯資料表設定。
/// </summary>
public sealed class FileAttachmentEntityConfiguration : IEntityTypeConfiguration<FileAttachmentEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<FileAttachmentEntity> builder)
    {
        builder.ToTable("file_attachments", table => table.HasComment("檔案與業務資料的關聯"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.FileId).HasComment("檔案");
        builder.HasOne<FileEntity>().WithMany().HasForeignKey(entity => entity.FileId).OnDelete(DeleteBehavior.Restrict);
        builder.HasIndex(entity => entity.FileId).IsUnique();
        builder.Property(entity => entity.OwnerType).HasMaxLength(50).HasComment("業務資料類型代號（例如 library、quote）");
        builder.Property(entity => entity.OwnerId).HasComment("業務資料識別碼；沒有對應資料的類型為 0");
        builder.Property(entity => entity.Category).HasMaxLength(50).HasComment("分類代號；沒有分類為空");
        builder.HasIndex(entity => new { entity.OwnerType, entity.OwnerId });
    }
}

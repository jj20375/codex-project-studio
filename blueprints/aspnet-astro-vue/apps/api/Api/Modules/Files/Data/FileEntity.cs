using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.Files.Data;

/// <summary>
/// 一個上傳的檔案（只存 metadata；檔案本體在檔案服務的物件儲存）。上傳完成並由檔案服務回呼確認後才是 ready，之前使用者看不到也下載不了。
/// </summary>
[TenantScoped(TenantScope.Required)]
public sealed class FileEntity : IHasTimestamps, IHasActors, ISoftDeletable
{
    /// <summary>識別碼（內部關聯用）。</summary>
    public long Id { get; set; }

    /// <summary>對外的識別碼；網址、token 與檔案服務都用它，不以 id 對外。</summary>
    public Guid PublicId { get; set; }

    /// <summary>上傳時的原始檔名，下載時還原。</summary>
    public required string OriginalName { get; set; }

    /// <summary>副檔名（小寫、不含點），決定允許的類型與檔頭比對。</summary>
    public required string Extension { get; set; }

    /// <summary>下載時回應的 Content-Type，由副檔名決定，不採信瀏覽器送來的值。</summary>
    public required string ContentType { get; set; }

    /// <summary>檔案大小（位元組）；建立時為宣告值，完成時由檔案服務實際計算並核對。</summary>
    public long SizeBytes { get; set; }

    /// <summary>檔案內容的 SHA-256（十六進位小寫）；完成前為 null。</summary>
    public string? Sha256 { get; set; }

    /// <summary>檔案服務中的物件 key，由 API 決定。</summary>
    public required string StorageKey { get; set; }

    /// <summary>上傳方式。</summary>
    public FileUploadMode UploadMode { get; set; }

    /// <summary>狀態。</summary>
    public FileStatus Status { get; set; }

    /// <summary>檔案服務確認存好的時間（UTC）；完成前為 null。</summary>
    public DateTime? CompletedAt { get; set; }

    /// <summary>物件已從檔案服務清除的時間（UTC）；刪除後保留期滿或逾時未完成的上傳由清理工作清除。</summary>
    public DateTime? PurgedAt { get; set; }

    /// <inheritdoc />
    public DateTime CreatedAt { get; set; }

    /// <inheritdoc />
    public DateTime UpdatedAt { get; set; }

    /// <inheritdoc />
    public long? CreatedBy { get; set; }

    /// <inheritdoc />
    public long? UpdatedBy { get; set; }

    /// <inheritdoc />
    public DateTime? DeletedAt { get; set; }

    /// <inheritdoc />
    public long? DeletedBy { get; set; }
}

/// <summary>
/// 檔案資料表設定。
/// </summary>
public sealed class FileEntityConfiguration : IEntityTypeConfiguration<FileEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<FileEntity> builder)
    {
        builder.ToTable("files", table => table.HasComment("上傳檔案的 metadata；檔案本體存在檔案服務"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.PublicId).HasComment("對外識別碼（uuid），網址與 token 使用");
        builder.HasIndex(entity => entity.PublicId).IsUnique();
        builder.Property(entity => entity.OriginalName).HasMaxLength(255).HasComment("原始檔名");
        builder.Property(entity => entity.Extension).HasMaxLength(10).HasComment("副檔名（小寫、不含點）");
        builder.Property(entity => entity.ContentType).HasMaxLength(150).HasComment("下載時的 Content-Type，由副檔名決定");
        builder.Property(entity => entity.SizeBytes).HasComment("檔案大小（位元組）");
        builder.Property(entity => entity.Sha256).HasMaxLength(64).HasComment("內容的 SHA-256；完成前為空");
        builder.Property(entity => entity.StorageKey).HasMaxLength(200).HasComment("檔案服務中的物件 key");
        builder.Property(entity => entity.UploadMode).HasConversion<SnakeCaseEnumConverter<FileUploadMode>>().HasMaxLength(50).HasComment("上傳方式：single 單次、chunked 分段");
        builder.Property(entity => entity.Status).HasConversion<SnakeCaseEnumConverter<FileStatus>>().HasMaxLength(50).HasComment("狀態：uploading 等待確認、ready 可下載");
        builder.Property(entity => entity.CompletedAt).HasComment("檔案服務確認存好的時間（UTC）；完成前為空");
        builder.Property(entity => entity.PurgedAt).HasComment("物件已從檔案服務清除的時間（UTC）；未清除為空");
        builder.HasIndex(entity => new { entity.Status, entity.CreatedAt });
    }
}

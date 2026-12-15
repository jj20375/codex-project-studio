using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.Notifications.Data;

/// <summary>
/// 寫給一位使用者的站內通知。內容在產生時依收件人的權限組好；查詢時再依收件人目前的權限（permission_code）
/// 與資料可見性（resource_type＋resource_id）過濾一次，收件人失去權限後就看不到，不會從通知洩漏資料。
/// </summary>
[TenantScoped(TenantScope.Optional)]
public sealed class NotificationEntity : IHasTimestamps, IHasActors
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>收件人帳號。</summary>
    public long UserId { get; set; }

    /// <summary>通知類型代號（「資源.事件」，例如 announcement、quote.approved），前端依此顯示圖示或分類。</summary>
    public required string TypeCode { get; set; }

    /// <summary>標題。</summary>
    public required string Title { get; set; }

    /// <summary>內文；只有標題時為 null。</summary>
    public string? Body { get; set; }

    /// <summary>點選後前往的站內路徑（以 / 開頭、不含對外前綴）；沒有連結時為 null。</summary>
    public string? LinkPath { get; set; }

    /// <summary>相關的業務資料類型；不關聯業務資料時為 null。</summary>
    public string? ResourceType { get; set; }

    /// <summary>相關的業務資料識別碼；不關聯業務資料時為 null。</summary>
    public long? ResourceId { get; set; }

    /// <summary>收件人必須擁有的權限代號；任何登入者都可看時為 null。</summary>
    public string? PermissionCode { get; set; }

    /// <summary>避免重複通知的鍵：同一位收件人同一個鍵只會收到一次；不需要去重時為 null。</summary>
    public string? DedupeKey { get; set; }

    /// <summary>收件人標示已讀的時間（UTC）；未讀為 null。</summary>
    public DateTime? ReadAt { get; set; }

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
/// 站內通知資料表設定。
/// </summary>
public sealed class NotificationEntityConfiguration : IEntityTypeConfiguration<NotificationEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<NotificationEntity> builder)
    {
        builder.ToTable("notifications", table => table.HasComment("站內通知；每位收件人一筆"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.UserId).HasComment("收件人帳號");
        builder.Property(entity => entity.TypeCode).HasMaxLength(100).HasComment("通知類型代號（例如 announcement）");
        builder.Property(entity => entity.Title).HasMaxLength(200).HasComment("標題");
        builder.Property(entity => entity.Body).HasMaxLength(2000).HasComment("內文；只有標題時為空");
        builder.Property(entity => entity.LinkPath).HasMaxLength(300).HasComment("點選後前往的站內路徑；沒有連結時為空");
        builder.Property(entity => entity.ResourceType).HasMaxLength(50).HasComment("相關業務資料類型；不關聯時為空");
        builder.Property(entity => entity.ResourceId).HasComment("相關業務資料識別碼；不關聯時為空");
        builder.Property(entity => entity.PermissionCode).HasMaxLength(100).HasComment("收件人必須擁有的權限代號；任何登入者可看時為空");
        builder.Property(entity => entity.DedupeKey).HasMaxLength(200).HasComment("去重鍵：同一收件人同一鍵只通知一次；不去重時為空");
        builder.Property(entity => entity.ReadAt).HasComment("標示已讀的時間（UTC）；未讀為空");
        builder.HasIndex(entity => new { entity.UserId, entity.DedupeKey }).IsUnique();
        builder.HasIndex(entity => new { entity.UserId, entity.CreatedAt });
        builder.HasIndex(entity => entity.CreatedAt);
    }
}

using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.PublicSite.Data;

/// <summary>
/// 公開網站的最新消息：後台管理，發布後由公開端點提供給未登入的訪客。內文為純文字，前端不以 HTML 顯示。
/// 啟用多組織時屬於租戶：由該租戶的帳號維護，公開網站顯示設定 PublicSite:TenantId 指定的租戶的消息。
/// </summary>
[TenantScoped(TenantScope.Required)]
public sealed class NewsPostEntity : IHasTimestamps, IHasActors, ISoftDeletable
{
    /// <summary>識別碼（內部使用）。</summary>
    public long Id { get; set; }

    /// <summary>公開網址使用的識別碼，不以 id 對外。</summary>
    public Guid PublicId { get; set; }

    /// <summary>標題。</summary>
    public required string Title { get; set; }

    /// <summary>摘要，列表與 meta description 使用；沒有時為 null。</summary>
    public string? Summary { get; set; }

    /// <summary>內文（純文字）。</summary>
    public required string Body { get; set; }

    /// <summary>是否發布。</summary>
    public bool IsPublished { get; set; }

    /// <summary>發布時間（UTC）；未發布為 null，設定未來時間代表排程發布。</summary>
    public DateTime? PublishedAt { get; set; }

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
/// 最新消息資料表設定。
/// </summary>
public sealed class NewsPostEntityConfiguration : IEntityTypeConfiguration<NewsPostEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<NewsPostEntity> builder)
    {
        builder.ToTable("news_posts", table => table.HasComment("公開網站的最新消息"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.PublicId).HasComment("公開網址使用的識別碼（uuid）");
        builder.HasIndex(entity => entity.PublicId).IsUnique();
        builder.Property(entity => entity.Title).HasMaxLength(200).HasComment("標題");
        builder.Property(entity => entity.Summary).HasMaxLength(500).HasComment("摘要；沒有時為空");
        builder.Property(entity => entity.Body).HasMaxLength(20000).HasComment("內文（純文字）");
        builder.Property(entity => entity.IsPublished).HasComment("是否發布");
        builder.Property(entity => entity.PublishedAt).HasComment("發布時間（UTC）；未發布為空，未來時間代表排程發布");
        builder.HasIndex(entity => new { entity.IsPublished, entity.PublishedAt });
    }
}

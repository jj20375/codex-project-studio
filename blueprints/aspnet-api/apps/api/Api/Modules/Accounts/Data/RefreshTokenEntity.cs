using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.Accounts.Data;

/// <summary>
/// refresh token 資料表的對應類別。只存 token 的雜湊，不存原文；同一次登入換發出來的 token 屬於同一個「家族」，
/// 登出或偵測到舊 token 被重複使用時整個家族一起撤銷。這張表以 token 雜湊查詢，換發時還不知道是誰，
/// 所以沒有對使用者資料表的外鍵；之後加上多租戶時，這張表也不套用租戶過濾，避免影響換發流程。
/// </summary>
public sealed class RefreshTokenEntity : IHasTimestamps
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>所屬帳號。</summary>
    public long UserId { get; set; }

    /// <summary>登入識別碼（家族）：同一次登入換發出的所有 token 相同；也寫進 access token，登出後 access token 立即失效。</summary>
    public Guid FamilyId { get; set; }

    /// <summary>token 的 SHA-256 雜湊（小寫十六進位 64 字元），全系統不重複。</summary>
    public required string TokenHash { get; set; }

    /// <summary>簽發時間（UTC）。</summary>
    public DateTime CreatedAt { get; set; }

    /// <inheritdoc />
    public DateTime UpdatedAt { get; set; }

    /// <summary>到期時間（UTC）。</summary>
    public DateTime ExpiresAt { get; set; }

    /// <summary>被換發的時間（UTC）；null 表示還沒用過。已用過的 token 再次出現就是重複使用。</summary>
    public DateTime? UsedAt { get; set; }

    /// <summary>被撤銷的時間（UTC）；null 表示沒有撤銷。登出、帳號停用與偵測到盜用都會撤銷。</summary>
    public DateTime? RevokedAt { get; set; }
}

/// <summary>
/// refresh token 資料表設定：表名、欄位長度、查詢用的索引與資料庫註解。
/// </summary>
public sealed class RefreshTokenEntityConfiguration : IEntityTypeConfiguration<RefreshTokenEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<RefreshTokenEntity> builder)
    {
        builder.ToTable("refresh_tokens", table => table.HasComment("refresh token，只存雜湊"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.UserId).HasComment("所屬帳號");
        builder.Property(entity => entity.FamilyId).HasComment("登入識別碼（家族），同一次登入換發出的 token 相同");
        builder.Property(entity => entity.TokenHash).HasMaxLength(64).HasComment("token 的 SHA-256 雜湊");
        builder.Property(entity => entity.CreatedAt).HasComment("簽發時間（UTC）");
        builder.Property(entity => entity.ExpiresAt).HasComment("到期時間（UTC）");
        builder.Property(entity => entity.UsedAt).HasComment("被換發的時間（UTC），已用過的 token 再出現就是重複使用");
        builder.Property(entity => entity.RevokedAt).HasComment("被撤銷的時間（UTC）");
        builder.HasIndex(entity => entity.TokenHash).IsUnique();
        builder.HasIndex(entity => entity.FamilyId);
        builder.HasIndex(entity => entity.UserId);
    }
}

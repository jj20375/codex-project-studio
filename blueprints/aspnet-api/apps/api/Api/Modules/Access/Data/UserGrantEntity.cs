using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.Access.Data;

/// <summary>
/// 個人加權或禁止；撤銷只填撤銷時間，不刪除，保留誰在什麼時候給過什麼權限。
/// </summary>
[TenantScoped(TenantScope.Required)]
public sealed class UserGrantEntity : IHasTimestamps, IHasActors
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>對象帳號。</summary>
    public long UserId { get; set; }

    /// <summary>權限代號。</summary>
    public required string PermissionCode { get; set; }

    /// <summary>加權或禁止；禁止優先於角色與加權。</summary>
    public GrantEffect Effect { get; set; }

    /// <summary>授權原因。</summary>
    public string? Reason { get; set; }

    /// <summary>設定者帳號。</summary>
    public long GrantedByUserId { get; set; }

    /// <summary>到期時間（UTC）；永久有效為 null。</summary>
    public DateTime? ExpiresAt { get; set; }

    /// <summary>撤銷時間（UTC）；未撤銷為 null。</summary>
    public DateTime? RevokedAt { get; set; }

    /// <summary>建立時間（UTC）。</summary>
    public DateTime CreatedAt { get; set; }

    /// <inheritdoc />
    public DateTime UpdatedAt { get; set; }

    /// <inheritdoc />
    public long? CreatedBy { get; set; }

    /// <inheritdoc />
    public long? UpdatedBy { get; set; }

    /// <summary>
    /// 在指定時間是否生效：未撤銷且未到期。
    /// </summary>
    /// <param name="now">目前時間（UTC）。</param>
    /// <returns>生效時為 true。</returns>
    public bool IsEffectiveAt(DateTime now) => RevokedAt is null && (ExpiresAt is null || ExpiresAt > now);
}

/// <summary>個人授權的效果；資料庫與 API 都存成 grant、deny。</summary>
public enum GrantEffect
{
    /// <summary>加權：在角色之外多給這個權限。</summary>
    [JsonStringEnumMemberName("grant")]
    Grant,

    /// <summary>禁止：不論角色或加權都拿掉這個權限。</summary>
    [JsonStringEnumMemberName("deny")]
    Deny,
}

/// <summary>
/// 個人授權資料表設定。
/// </summary>
public sealed class UserGrantEntityConfiguration : IEntityTypeConfiguration<UserGrantEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<UserGrantEntity> builder)
    {
        builder.ToTable("user_grants", table => table.HasComment("個人加權與禁止"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.UserId).HasComment("對象帳號");
        builder.HasOne<Accounts.Data.UserEntity>().WithMany().HasForeignKey(entity => entity.UserId).OnDelete(DeleteBehavior.Cascade);
        builder.Property(entity => entity.PermissionCode).HasMaxLength(100).HasComment("權限代號");
        builder.Property(entity => entity.Effect).HasConversion<SnakeCaseEnumConverter<GrantEffect>>().HasMaxLength(50).HasComment("效果：grant 加權、deny 禁止；禁止優先");
        builder.Property(entity => entity.Reason).HasMaxLength(500).HasComment("授權原因");
        builder.Property(entity => entity.GrantedByUserId).HasComment("設定者帳號");
        builder.Property(entity => entity.ExpiresAt).HasComment("到期時間（UTC），永久有效為空");
        builder.Property(entity => entity.RevokedAt).HasComment("撤銷時間（UTC），未撤銷為空");
        builder.Property(entity => entity.CreatedAt).HasComment("建立時間（UTC）");
    }
}

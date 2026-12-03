using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace {{projectName.pascal}}.Api.Modules.Accounts.Data;

/// <summary>
/// 員工帳號資料表的對應類別；只在資料層與帳號 Service 使用，對外一律轉成契約，密碼雜湊不離開後端。
/// </summary>
public sealed class UserEntity
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>登入用電子郵件，已轉成小寫並去除前後空白。</summary>
    public required string Email { get; set; }

    /// <summary>顯示名稱。</summary>
    public required string DisplayName { get; set; }

    /// <summary>密碼雜湊（ASP.NET Core Identity 的 PasswordHasher 格式，內含演算法版本與鹽）。</summary>
    public required string PasswordHash { get; set; }

    /// <summary>角色代號，對應 AppRoles。</summary>
    public required string Role { get; set; }

    /// <summary>是否啟用；停用的帳號不能登入，既有的登入也會失效。</summary>
    public bool IsActive { get; set; } = true;

    /// <summary>連續登入失敗次數，成功登入或被鎖定時歸零。</summary>
    public int FailedLoginCount { get; set; }

    /// <summary>鎖定到期時間（UTC）；未鎖定為 null。</summary>
    public DateTimeOffset? LockedUntil { get; set; }

    /// <summary>授權版本；帳號停用、改密碼或改角色時遞增，access token 內的版本不符就失效；從 1 開始。</summary>
    public int AuthVersion { get; set; } = 1;

    /// <summary>建立時間（UTC）。</summary>
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>
/// 員工帳號資料表設定：表名、欄位長度、唯一索引與資料庫註解。
/// </summary>
public sealed class UserEntityConfiguration : IEntityTypeConfiguration<UserEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<UserEntity> builder)
    {
        builder.ToTable("users", table => table.HasComment("員工帳號"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.Email).HasMaxLength(256).HasComment("登入用電子郵件（小寫）");
        builder.HasIndex(entity => entity.Email).IsUnique();
        builder.Property(entity => entity.DisplayName).HasMaxLength(100).HasComment("顯示名稱");
        builder.Property(entity => entity.PasswordHash).HasMaxLength(256).HasComment("密碼雜湊");
        builder.Property(entity => entity.Role).HasMaxLength(50).HasComment("角色代號");
        builder.Property(entity => entity.IsActive).HasComment("是否啟用");
        builder.Property(entity => entity.FailedLoginCount).HasComment("連續登入失敗次數");
        builder.Property(entity => entity.LockedUntil).HasComment("鎖定到期時間（UTC）");
        builder.Property(entity => entity.AuthVersion).HasDefaultValue(1).HasComment("授權版本，遞增後既有的 access token 失效");
        builder.Property(entity => entity.CreatedAt).HasComment("建立時間（UTC）");
    }
}

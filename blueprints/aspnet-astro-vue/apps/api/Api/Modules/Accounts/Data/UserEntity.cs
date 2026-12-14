using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;

namespace {{projectName.pascal}}.Api.Modules.Accounts.Data;

/// <summary>
/// 員工帳號資料表的對應類別；只在資料層與帳號 Service 使用，對外一律轉成契約，密碼雜湊不離開後端。
/// 宣告為 partial：勾選的能力（例如部門樹）以另一個檔案補上自己的欄位，不修改這個檔案。
/// 啟用多組織時屬於租戶，平台管理員的帳號不屬於任何租戶。
/// </summary>
[TenantScoped(TenantScope.Optional)]
public sealed partial class UserEntity : IHasTimestamps, IHasActors
{
    /// <summary>識別碼。</summary>
    public long Id { get; set; }

    /// <summary>登入用電子郵件，已轉成小寫並去除前後空白；全系統唯一，登入時不需要先選租戶。</summary>
    public required string Email { get; set; }

    /// <summary>顯示名稱。</summary>
    public required string DisplayName { get; set; }

    /// <summary>密碼雜湊（ASP.NET Core Identity 的 PasswordHasher 格式，內含演算法版本與鹽）。</summary>
    public required string PasswordHash { get; set; }

    /// <summary>角色；尚未指派為 null，此時沒有任何角色權限。</summary>
    public long? RoleId { get; set; }

    /// <summary>資料範圍，與功能權限分開計算。</summary>
    public DataScope DataScope { get; set; } = DataScope.Own;

    /// <summary>是否啟用；停用的帳號不能登入，既有的登入也會失效。</summary>
    public bool IsActive { get; set; } = true;

    /// <summary>連續登入失敗次數，成功登入或被鎖定時歸零。</summary>
    public int FailedLoginCount { get; set; }

    /// <summary>鎖定到期時間（UTC）；未鎖定為 null。</summary>
    public DateTimeOffset? LockedUntil { get; set; }

    /// <summary>授權版本；帳號停用、改密碼或改授權時遞增，access token 內的版本不符就失效；從 1 開始。</summary>
    public int AuthVersion { get; set; } = 1;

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
/// 員工帳號資料表設定：表名、欄位長度、唯一索引與資料庫註解。
/// </summary>
public sealed class UserEntityConfiguration : IEntityTypeConfiguration<UserEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<UserEntity> builder)
    {
        builder.ToTable("users", table => table.HasComment("員工帳號"));
        builder.Property(entity => entity.Id).HasComment("識別碼");
        builder.Property(entity => entity.Email).HasMaxLength(256).HasComment("登入用電子郵件（小寫，全系統唯一）");
        builder.HasIndex(entity => entity.Email).IsUnique();
        builder.Property(entity => entity.DisplayName).HasMaxLength(100).HasComment("顯示名稱");
        builder.Property(entity => entity.PasswordHash).HasMaxLength(256).HasComment("密碼雜湊");
        builder.Property(entity => entity.RoleId).HasComment("角色；尚未指派為空");
        builder.HasOne<Access.Data.RoleEntity>().WithMany().HasForeignKey(entity => entity.RoleId).OnDelete(DeleteBehavior.Restrict);
        builder.Property(entity => entity.DataScope).HasConversion<SnakeCaseEnumConverter<DataScope>>().HasMaxLength(50)
            .HasComment("資料範圍：own、department、department_tree、tenant");
        builder.Property(entity => entity.IsActive).HasComment("是否啟用");
        builder.Property(entity => entity.FailedLoginCount).HasComment("連續登入失敗次數");
        builder.Property(entity => entity.LockedUntil).HasComment("鎖定到期時間（UTC）");
        builder.Property(entity => entity.AuthVersion).HasDefaultValue(1).HasComment("授權版本，遞增後既有的 access token 失效");
        builder.Property(entity => entity.CreatedAt).HasComment("建立時間（UTC）");
    }
}

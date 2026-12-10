using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

// 帳號的部門欄位屬於部門樹能力：以 partial 補在帳號 Entity 上，基礎的帳號模組不需要知道部門
#pragma warning disable IDE0130
namespace {{projectName.pascal}}.Api.Modules.Accounts.Data;
#pragma warning restore IDE0130

/// <summary>
/// 帳號所屬的部門。
/// </summary>
public sealed partial class UserEntity
{
    /// <summary>所屬部門；沒有部門的帳號，部門資料範圍退回 own。</summary>
    public long? DepartmentId { get; set; }
}

/// <summary>
/// 帳號部門欄位的設定：外鍵到 departments，部門仍有帳號時不能刪除。
/// </summary>
public sealed class UserDepartmentConfiguration : IEntityTypeConfiguration<UserEntity>
{
    /// <inheritdoc />
    public void Configure(EntityTypeBuilder<UserEntity> builder)
    {
        builder.Property(entity => entity.DepartmentId).HasComment("所屬部門；沒有部門的帳號資料範圍退回 own");
        builder.HasOne<Departments.Data.DepartmentEntity>().WithMany().HasForeignKey(entity => entity.DepartmentId).OnDelete(DeleteBehavior.Restrict);
    }
}

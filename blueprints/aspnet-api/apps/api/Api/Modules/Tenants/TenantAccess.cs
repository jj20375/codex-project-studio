using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Modules.Tenants.Data;

namespace {{projectName.pascal}}.Api.Modules.Tenants;

/// <summary>
/// 平台層權限：只給不屬於任何租戶的平台帳號，不能放進租戶的角色。
/// </summary>
public sealed class TenantPermissionGroup : IPermissionGroup
{
    /// <summary>查看租戶。</summary>
    public const string TenantRead = "tenant.read";

    /// <summary>新增租戶與它的第一位管理員。</summary>
    public const string TenantCreate = "tenant.create";

    /// <summary>修改租戶名稱、啟用狀態與權限上限。</summary>
    public const string TenantUpdate = "tenant.update";

    /// <inheritdoc />
    public IEnumerable<PermissionDefinition> Definitions =>
    [
        new(TenantRead, "租戶", "查看", IsPlatform: true),
        new(TenantCreate, "租戶", "新增", IsPlatform: true),
        new(TenantUpdate, "租戶", "修改", IsPlatform: true),
    ];
}

/// <summary>
/// 在 access token 加入帳號所屬的租戶；之後每個請求的查詢過濾與寫入都以它為準。
/// </summary>
/// <param name="tenants">租戶資料。</param>
public sealed class TenantClaimSource(ITenantRepository tenants) : IAccessTokenClaimSource
{
    /// <inheritdoc />
    public async Task<IReadOnlyList<Claim>> ClaimsForAsync(long userId, CancellationToken cancellationToken) =>
        await tenants.MembershipAsync(userId, cancellationToken) is { TenantId: { } tenantId }
            ? [new Claim(AuthClaims.TenantClaim, tenantId.ToString(CultureInfo.InvariantCulture))]
            : [];
}

/// <summary>
/// 所屬租戶停用後，該租戶的帳號不能登入、換發，既有登入在下一個請求失效。
/// </summary>
/// <param name="tenants">租戶資料。</param>
public sealed class TenantAccountGate(ITenantRepository tenants) : IAccountGate
{
    /// <inheritdoc />
    public async Task<bool> AllowsAsync(long userId, CancellationToken cancellationToken) =>
        await tenants.MembershipAsync(userId, cancellationToken) is { IsActive: true };
}

/// <summary>
/// 套用租戶的權限上限；平台帳號只保留平台層權限（管理租戶），看不到任何租戶的業務功能。
/// </summary>
/// <param name="tenants">租戶資料。</param>
public sealed class TenantAccessAdjuster(ITenantRepository tenants) : IAccessAdjuster
{
    /// <inheritdoc />
    public async Task<UserAccess> AdjustAsync(UserAccess access, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(access);
        var membership = await tenants.MembershipAsync(access.UserId, cancellationToken);
        if (membership is null)
        {
            return access with { Permissions = new HashSet<string>() };
        }

        if (membership.TenantId is null)
        {
            var platform = PermissionCatalog.All.Where(permission => permission.IsPlatform).Select(permission => permission.Code).ToHashSet(StringComparer.Ordinal);
            return access with { RoleName = "平台管理員", DataScope = DataScope.Own, Permissions = platform, IsPlatform = true };
        }

        if (membership.PermissionCeilingJson is not { } ceilingJson)
        {
            return access;
        }

        var ceiling = JsonSerializer.Deserialize<List<string>>(ceilingJson) ?? [];
        return access with { Permissions = access.Permissions.Intersect(ceiling, StringComparer.Ordinal).ToHashSet(StringComparer.Ordinal) };
    }
}

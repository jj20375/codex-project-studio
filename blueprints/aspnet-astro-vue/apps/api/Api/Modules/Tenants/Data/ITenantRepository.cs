namespace {{projectName.pascal}}.Api.Modules.Tenants.Data;

/// <summary>
/// 租戶資料來源。
/// </summary>
public interface ITenantRepository
{
    /// <summary>
    /// 取得帳號所屬的租戶與租戶狀態；登入、換發與每次請求都會呼叫，以已驗證的帳號識別碼跨租戶查詢。
    /// </summary>
    /// <param name="userId">帳號。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>所屬租戶；帳號不存在時為 null。</returns>
    Task<TenantMembership?> MembershipAsync(long userId, CancellationToken cancellationToken);

    /// <summary>
    /// 列出全部租戶與各自的帳號數。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>依建立順序排列的租戶。</returns>
    Task<IReadOnlyList<(TenantEntity Tenant, int UserCount)>> ListAsync(CancellationToken cancellationToken);

    /// <summary>
    /// 找租戶（追蹤）。
    /// </summary>
    /// <param name="tenantId">租戶。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>租戶；不存在時為 null。</returns>
    Task<TenantEntity?> FindAsync(long tenantId, CancellationToken cancellationToken);

    /// <summary>
    /// 是否已有同名租戶。
    /// </summary>
    /// <param name="name">名稱。</param>
    /// <param name="exceptTenantId">修改時排除的租戶自己。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>已有同名租戶時為 true。</returns>
    Task<bool> NameTakenAsync(string name, long? exceptTenantId, CancellationToken cancellationToken);

    /// <summary>
    /// 新增租戶並寫入資料庫以取得識別碼。
    /// </summary>
    /// <param name="tenant">租戶。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task AddAsync(TenantEntity tenant, CancellationToken cancellationToken);

    /// <summary>
    /// 儲存變更。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>非同步作業。</returns>
    Task SaveChangesAsync(CancellationToken cancellationToken);
}

/// <summary>
/// 帳號所屬的租戶。
/// </summary>
/// <param name="TenantId">租戶；平台帳號為 null。</param>
/// <param name="IsActive">租戶是否啟用；平台帳號為 true。</param>
/// <param name="PermissionCeilingJson">租戶的權限上限（JSON 陣列）；不限制或平台帳號為 null。</param>
public sealed record TenantMembership(long? TenantId, bool IsActive, string? PermissionCeilingJson);

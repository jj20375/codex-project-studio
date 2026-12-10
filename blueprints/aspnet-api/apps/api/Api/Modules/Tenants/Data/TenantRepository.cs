using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.Tenants.Data;

/// <summary>
/// 以 EF Core 存取租戶。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class TenantRepository(AppDbContext db) : ITenantRepository
{
    /// <inheritdoc />
    public async Task<TenantMembership?> MembershipAsync(long userId, CancellationToken cancellationToken)
    {
        // 登入與換發時還不知道租戶，以已驗證的帳號識別碼跨租戶查詢
        var users = await db.Users.IgnoreQueryFilters().Where(user => user.Id == userId)
            .Select(user => new { TenantId = EF.Property<long?>(user, TenantModelContributor.TenantProperty) }).ToListAsync(cancellationToken);
        if (users is not [var user])
        {
            return null;
        }

        if (user.TenantId is not { } tenantId)
        {
            return new TenantMembership(null, true, null);
        }

        var tenant = await db.Set<TenantEntity>().AsNoTracking().SingleAsync(row => row.Id == tenantId, cancellationToken);
        return new TenantMembership(tenant.Id, tenant.IsActive, tenant.PermissionCeilingJson);
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<(TenantEntity Tenant, int UserCount)>> ListAsync(CancellationToken cancellationToken)
    {
        var tenants = await db.Set<TenantEntity>().AsNoTracking().OrderBy(tenant => tenant.Id).ToListAsync(cancellationToken);
        var counts = await db.Users.IgnoreQueryFilters()
            .GroupBy(user => EF.Property<long?>(user, TenantModelContributor.TenantProperty))
            .Select(group => new { TenantId = group.Key, Count = group.Count() })
            .ToListAsync(cancellationToken);
        return [.. tenants.Select(tenant => (tenant, counts.FirstOrDefault(row => row.TenantId == tenant.Id)?.Count ?? 0))];
    }

    /// <inheritdoc />
    public Task<TenantEntity?> FindAsync(long tenantId, CancellationToken cancellationToken) =>
        db.Set<TenantEntity>().SingleOrDefaultAsync(tenant => tenant.Id == tenantId, cancellationToken);

    /// <inheritdoc />
    public Task<bool> NameTakenAsync(string name, long? exceptTenantId, CancellationToken cancellationToken) =>
        db.Set<TenantEntity>().AnyAsync(tenant => tenant.Name == name && tenant.Id != exceptTenantId, cancellationToken);

    /// <inheritdoc />
    public async Task AddAsync(TenantEntity tenant, CancellationToken cancellationToken)
    {
        db.Set<TenantEntity>().Add(tenant);
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <inheritdoc />
    public Task SaveChangesAsync(CancellationToken cancellationToken) => db.SaveChangesAsync(cancellationToken);
}

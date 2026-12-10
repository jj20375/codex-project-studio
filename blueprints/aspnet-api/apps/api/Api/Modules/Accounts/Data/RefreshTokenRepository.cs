using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

namespace {{projectName.pascal}}.Api.Modules.Accounts.Data;

/// <summary>
/// 以 EF Core 存取 refresh token 資料表。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class RefreshTokenRepository(AppDbContext db) : IRefreshTokenRepository
{
    /// <inheritdoc />
    public async Task AddAsync(RefreshTokenEntity token, CancellationToken cancellationToken)
    {
        db.RefreshTokens.Add(token);
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <inheritdoc />
    public Task<RefreshTokenEntity?> FindByHashAsync(string tokenHash, CancellationToken cancellationToken) =>
        db.RefreshTokens.AsNoTracking().SingleOrDefaultAsync(token => token.TokenHash == tokenHash, cancellationToken);

    /// <inheritdoc />
    public async Task<bool> TryMarkUsedAsync(long id, DateTime usedAt, CancellationToken cancellationToken) =>
        await db.RefreshTokens
            .Where(token => token.Id == id && token.UsedAt == null && token.RevokedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(token => token.UsedAt, usedAt), cancellationToken) == 1;

    /// <inheritdoc />
    public async Task RevokeFamilyAsync(Guid familyId, DateTime revokedAt, CancellationToken cancellationToken) =>
        await db.RefreshTokens
            .Where(token => token.FamilyId == familyId && token.RevokedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(token => token.RevokedAt, revokedAt), cancellationToken);

    /// <inheritdoc />
    public async Task RevokeAllForUserAsync(long userId, DateTime revokedAt, CancellationToken cancellationToken) =>
        await db.RefreshTokens
            .Where(token => token.UserId == userId && token.RevokedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(token => token.RevokedAt, revokedAt), cancellationToken);

    /// <inheritdoc />
    public Task<bool> IsFamilyActiveAsync(Guid familyId, DateTime now, CancellationToken cancellationToken) =>
        db.RefreshTokens.AnyAsync(token => token.FamilyId == familyId && token.RevokedAt == null && token.ExpiresAt > now, cancellationToken);
}

using {{projectName.pascal}}.Api.Modules.Accounts.Data;

namespace {{projectName.pascal}}.Api.Tests.Modules.Accounts;

/// <summary>以記憶體清單模擬 refresh token 資料表，條件式更新的語意與資料庫一致。</summary>
internal sealed class FakeRefreshTokenRepository : IRefreshTokenRepository
{
    /// <summary>目前所有 token。</summary>
    public List<RefreshTokenEntity> Tokens { get; } = [];

    /// <summary>設為 true 時，下一次 <see cref="TryMarkUsedAsync"/> 一律失敗，模擬另一個請求搶先換發。</summary>
    public bool LoseTheRace { get; set; }

    public Task AddAsync(RefreshTokenEntity token, CancellationToken cancellationToken)
    {
        token.Id = Tokens.Count + 1;
        Tokens.Add(token);
        return Task.CompletedTask;
    }

    public Task<RefreshTokenEntity?> FindByHashAsync(string tokenHash, CancellationToken cancellationToken) =>
        Task.FromResult(Tokens.SingleOrDefault(token => token.TokenHash == tokenHash));

    public Task<bool> TryMarkUsedAsync(long id, DateTime usedAt, CancellationToken cancellationToken)
    {
        var token = Tokens.Single(candidate => candidate.Id == id);
        if (LoseTheRace || token.UsedAt is not null || token.RevokedAt is not null)
        {
            return Task.FromResult(false);
        }

        token.UsedAt = usedAt;
        return Task.FromResult(true);
    }

    public Task RevokeFamilyAsync(Guid familyId, DateTime revokedAt, CancellationToken cancellationToken)
    {
        foreach (var token in Tokens.Where(token => token.FamilyId == familyId && token.RevokedAt is null))
        {
            token.RevokedAt = revokedAt;
        }

        return Task.CompletedTask;
    }

    public Task RevokeAllForUserAsync(long userId, DateTime revokedAt, CancellationToken cancellationToken)
    {
        foreach (var token in Tokens.Where(token => token.UserId == userId && token.RevokedAt is null))
        {
            token.RevokedAt = revokedAt;
        }

        return Task.CompletedTask;
    }

    public Task<bool> IsFamilyActiveAsync(Guid familyId, DateTime now, CancellationToken cancellationToken) =>
        Task.FromResult(Tokens.Any(token => token.FamilyId == familyId && token.RevokedAt is null && token.ExpiresAt > now));
}

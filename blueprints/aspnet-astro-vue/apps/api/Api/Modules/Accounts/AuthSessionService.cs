using System.Security.Claims;
using Microsoft.Extensions.Logging;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Transactions;
using {{projectName.pascal}}.Api.Modules.Accounts.Data;

namespace {{projectName.pascal}}.Api.Modules.Accounts;

/// <summary>
/// 登入狀態的簽發與維持：登入後發 access token 與 refresh token、用 refresh token 換發（每次輪替）、
/// 登出時撤銷。refresh token 只存雜湊；舊 token 被重複使用代表可能被盜用，整次登入立即撤銷。
/// 帳密驗證與鎖定規則在 <see cref="AccountsService"/>，這裡只管 token。
/// </summary>
/// <param name="accounts">帳號業務邏輯：驗證帳密、取得換發時最新的登入者資料。</param>
/// <param name="refreshTokens">refresh token 資料來源。</param>
/// <param name="issuer">access token 發行者。</param>
/// <param name="settings">登入設定：refresh token 時效與重複使用的寬限秒數。</param>
/// <param name="unitOfWork">交易；換發的各個寫入一起提交或一起還原。</param>
/// <param name="timeProvider">時間來源，測試時可替換。</param>
/// <param name="logger">記錄偵測到的 refresh token 重複使用（不含 token 內容）。</param>
/// <param name="claimSources">模組在 access token 加入的宣告（例如多組織的 tenant_id）。</param>
public sealed partial class AuthSessionService(
    AccountsService accounts,
    IRefreshTokenRepository refreshTokens,
    IAccessTokenIssuer issuer,
    AuthSettings settings,
    IUnitOfWork unitOfWork,
    TimeProvider timeProvider,
    ILogger<AuthSessionService> logger,
    IEnumerable<IAccessTokenClaimSource> claimSources)
{
    /// <summary>
    /// 以電子郵件與密碼登入；成功時開一次新的登入（新的 refresh token 家族）並簽發兩種 token。
    /// </summary>
    /// <param name="request">登入請求。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>登入結果；成功時含簽發的內容。</returns>
    public async Task<LoginSessionResult> LoginAsync(LoginRequest request, CancellationToken cancellationToken)
    {
        var login = await accounts.LoginAsync(request, cancellationToken);
        if (login is not { Outcome: LoginOutcome.Succeeded, User: { } user, AuthVersion: { } version })
        {
            return new LoginSessionResult(login.Outcome);
        }

        var issued = await unitOfWork.ExecuteAsync(() => IssueAsync(user, version, Guid.NewGuid(), cancellationToken), cancellationToken);
        return new LoginSessionResult(LoginOutcome.Succeeded, issued);
    }

    /// <summary>
    /// 用 refresh token 換發：舊 token 作廢、簽發新的 access token 與 refresh token（同一次登入、重新計算時效）。
    /// 舊 token 在寬限時間內再出現視為多個分頁同時換發，只回請重試；超過寬限時間才出現就是盜用，整次登入撤銷並寫入警告紀錄。
    /// </summary>
    /// <param name="refreshToken">Cookie 裡的 refresh token 原文。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>換發結果。</returns>
    public Task<RefreshResult> RefreshAsync(string refreshToken, CancellationToken cancellationToken) =>
        unitOfWork.ExecuteAsync(async () =>
        {
            var now = timeProvider.GetUtcNow().UtcDateTime;
            var token = await refreshTokens.FindByHashAsync(RefreshTokenCodec.Hash(refreshToken), cancellationToken);
            if (token is null || token.RevokedAt is not null || token.ExpiresAt <= now)
            {
                return new RefreshResult(RefreshOutcome.Invalid);
            }

            if (token.UsedAt is { } usedAt)
            {
                if (now - usedAt <= TimeSpan.FromSeconds(settings.ReuseGraceSeconds))
                {
                    return new RefreshResult(RefreshOutcome.Retry);
                }

                // 寬限時間之後才拿舊 token 來換：真正的使用者手上只會有最新的 token，所以可能被盜用，整次登入撤銷
                await refreshTokens.RevokeFamilyAsync(token.FamilyId, now, cancellationToken);
                LogTokenReuse(token.UserId);
                return new RefreshResult(RefreshOutcome.Invalid);
            }

            var current = await accounts.GetSessionUserAsync(token.UserId, cancellationToken);
            if (current is null)
            {
                await refreshTokens.RevokeFamilyAsync(token.FamilyId, now, cancellationToken);
                return new RefreshResult(RefreshOutcome.Invalid);
            }

            // 條件式更新：兩個請求同時用同一個 token 換發時，只有一個會成功
            if (!await refreshTokens.TryMarkUsedAsync(token.Id, now, cancellationToken))
            {
                return new RefreshResult(RefreshOutcome.Retry);
            }

            var issued = await IssueAsync(current.User, current.AuthVersion, token.FamilyId, cancellationToken);
            return new RefreshResult(RefreshOutcome.Succeeded, issued);
        }, cancellationToken);

    /// <summary>
    /// 登出：撤銷這次登入的所有 token，對應的 access token 也在下一次請求失效。token 不存在或已失效也視為成功。
    /// </summary>
    /// <param name="refreshToken">Cookie 裡的 refresh token 原文。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>非同步作業。</returns>
    public async Task LogoutAsync(string refreshToken, CancellationToken cancellationToken)
    {
        var token = await refreshTokens.FindByHashAsync(RefreshTokenCodec.Hash(refreshToken), cancellationToken);
        if (token is not null)
        {
            await refreshTokens.RevokeFamilyAsync(token.FamilyId, timeProvider.GetUtcNow().UtcDateTime, cancellationToken);
        }
    }

    /// <summary>記錄偵測到 refresh token 被重複使用；只記帳號識別碼，不含任何 token 內容。</summary>
    [LoggerMessage(Level = LogLevel.Warning, Message = "偵測到使用者 {UserId} 的 refresh token 被重複使用，已撤銷這次登入")]
    private partial void LogTokenReuse(long userId);

    /// <summary>簽發一組新的 token：寫入 refresh token 的雜湊，並發行 access token。</summary>
    private async Task<IssuedSession> IssueAsync(CurrentUserResponse user, int authVersion, Guid familyId, CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var (token, hash) = RefreshTokenCodec.Generate();
        var expires = now.AddDays(settings.RefreshTokenDays);
        await refreshTokens.AddAsync(
            new RefreshTokenEntity { UserId = user.Id, FamilyId = familyId, TokenHash = hash, CreatedAt = now.UtcDateTime, ExpiresAt = expires.UtcDateTime },
            cancellationToken);
        var claims = new List<Claim>();
        foreach (var source in claimSources)
        {
            claims.AddRange(await source.ClaimsForAsync(user.Id, cancellationToken));
        }

        var access = issuer.Issue(new AccessTokenSubject(user.Id, user.DisplayName, authVersion, familyId, claims));
        return new IssuedSession(new SessionResponse(access.Token, access.ExpiresAt, user), token, expires);
    }
}

using Microsoft.AspNetCore.Identity;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Transactions;
using {{projectName.pascal}}.Api.Modules.Accounts.Data;

namespace {{projectName.pascal}}.Api.Modules.Accounts;

/// <summary>
/// 員工帳號的業務規則：帳密驗證與鎖定、帳號管理、登入是否仍有效。不碰 HTTP；token 的簽發與換發在 <see cref="AuthSessionService"/>。
/// </summary>
/// <param name="repository">帳號資料來源。</param>
/// <param name="passwordHasher">密碼雜湊（PBKDF2，含鹽與版本）。</param>
/// <param name="timeProvider">時間來源，測試時可替換。</param>
/// <param name="refreshTokens">refresh token 資料來源：確認登入是否仍有效，帳號停用時撤銷全部登入。</param>
/// <param name="unitOfWork">交易；帳號狀態與 token 撤銷一起提交或一起還原。</param>
public sealed class AccountsService(IUserRepository repository, IPasswordHasher<UserEntity> passwordHasher, TimeProvider timeProvider, IRefreshTokenRepository refreshTokens, IUnitOfWork unitOfWork) : IUserSessionValidator
{
    /// <summary>密碼最短長度；長度比字元種類更能抵抗猜測，因此只限制長度。</summary>
    public const int MinPasswordLength = 12;

    /// <summary>密碼最長長度，避免超長輸入拖慢雜湊。</summary>
    public const int MaxPasswordLength = 128;

    /// <summary>連續失敗幾次後鎖定。</summary>
    public const int MaxFailedLogins = 5;

    /// <summary>鎖定時間。</summary>
    public static readonly TimeSpan LockoutDuration = TimeSpan.FromMinutes(15);

    /// <summary>帳號不存在時用來計算雜湊的替身，讓回應時間與密碼錯誤相近，無法藉由時間差判斷帳號是否存在。</summary>
    private static readonly UserEntity _timingPlaceholder = new() { Email = string.Empty, DisplayName = string.Empty, PasswordHash = string.Empty, Role = string.Empty };

    /// <summary>
    /// 以電子郵件與密碼登入；失敗會累計次數，達上限時鎖定一段時間。
    /// </summary>
    /// <param name="request">登入請求。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>登入結果；成功時含登入者資料與授權版本。</returns>
    public async Task<LoginResult> LoginAsync(LoginRequest request, CancellationToken cancellationToken)
    {
        var user = await repository.FindByEmailAsync(NormalizeEmail(request.Email), cancellationToken);
        if (user is null || !user.IsActive)
        {
            _ = passwordHasher.HashPassword(_timingPlaceholder, request.Password);
            return new LoginResult(LoginOutcome.InvalidCredentials);
        }

        var now = timeProvider.GetUtcNow();
        if (user.LockedUntil > now)
        {
            return new LoginResult(LoginOutcome.LockedOut);
        }

        var verification = passwordHasher.VerifyHashedPassword(user, user.PasswordHash, request.Password);
        if (verification == PasswordVerificationResult.Failed)
        {
            user.FailedLoginCount++;
            var locked = user.FailedLoginCount >= MaxFailedLogins;
            if (locked)
            {
                user.LockedUntil = now + LockoutDuration;
                user.FailedLoginCount = 0;
            }

            await repository.SaveChangesAsync(cancellationToken);
            return new LoginResult(locked ? LoginOutcome.LockedOut : LoginOutcome.InvalidCredentials);
        }

        user.FailedLoginCount = 0;
        user.LockedUntil = null;
        if (verification == PasswordVerificationResult.SuccessRehashNeeded)
        {
            // 雜湊演算法或強度升級後，於使用者下次登入時換成新格式
            user.PasswordHash = passwordHasher.HashPassword(user, request.Password);
        }

        await repository.SaveChangesAsync(cancellationToken);
        return new LoginResult(LoginOutcome.Succeeded, ToCurrentUser(user), user.AuthVersion);
    }

    /// <summary>
    /// 取得目前登入者的資料。
    /// </summary>
    /// <param name="userId">access token 內的識別碼。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>登入者資料；帳號不存在或已停用時為 null。</returns>
    public async Task<CurrentUserResponse?> GetCurrentUserAsync(long userId, CancellationToken cancellationToken)
    {
        var user = await repository.FindByIdAsync(userId, cancellationToken);
        return user is { IsActive: true } ? ToCurrentUser(user) : null;
    }

    /// <summary>
    /// 換發時取得仍然有效的登入者與目前的授權版本。
    /// </summary>
    /// <param name="userId">refresh token 所屬帳號。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>登入者與授權版本；帳號不存在或已停用時為 null（此時不能換發）。</returns>
    public async Task<SessionUser?> GetSessionUserAsync(long userId, CancellationToken cancellationToken)
    {
        var user = await repository.FindForSessionAsync(userId, cancellationToken);
        return user is { IsActive: true } ? new SessionUser(ToCurrentUser(user), user.AuthVersion) : null;
    }

    /// <inheritdoc />
    public async Task<bool> IsValidAsync(long userId, int authVersion, Guid sessionId, CancellationToken cancellationToken)
    {
        var user = await repository.FindForSessionAsync(userId, cancellationToken);
        return user is { IsActive: true }
            && user.AuthVersion == authVersion
            && await refreshTokens.IsFamilyActiveAsync(sessionId, timeProvider.GetUtcNow().UtcDateTime, cancellationToken);
    }

    /// <summary>
    /// 列出全部員工帳號。
    /// </summary>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>帳號清單。</returns>
    public async Task<IReadOnlyList<UserResponse>> ListUsersAsync(CancellationToken cancellationToken)
    {
        var users = await repository.ListAsync(cancellationToken);
        return [.. users.Select(ToResponse)];
    }

    /// <summary>
    /// 新增員工帳號；API 與建立管理員指令共用，規則只寫在這裡。
    /// </summary>
    /// <param name="request">帳號內容。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>新增結果。</returns>
    public async Task<CreateUserResult> CreateUserAsync(CreateUserRequest request, CancellationToken cancellationToken)
    {
        if (!AppRoles.All.Contains(request.Role, StringComparer.Ordinal))
        {
            return new CreateUserResult(CreateUserOutcome.UnknownRole);
        }

        if (request.Password.Length is < MinPasswordLength or > MaxPasswordLength)
        {
            return new CreateUserResult(CreateUserOutcome.InvalidPassword);
        }

        var email = NormalizeEmail(request.Email);
        if (await repository.FindByEmailAsync(email, cancellationToken) is not null)
        {
            return new CreateUserResult(CreateUserOutcome.EmailTaken);
        }

        var user = new UserEntity
        {
            Email = email,
            DisplayName = request.DisplayName.Trim(),
            PasswordHash = string.Empty,
            Role = request.Role,
            CreatedAt = timeProvider.GetUtcNow(),
        };
        user.PasswordHash = passwordHasher.HashPassword(user, request.Password);
        return await repository.AddAsync(user, cancellationToken)
            ? new CreateUserResult(CreateUserOutcome.Created, ToResponse(user))
            : new CreateUserResult(CreateUserOutcome.EmailTaken);
    }

    /// <summary>
    /// 啟用或停用帳號；狀態改變時遞增授權版本並撤銷全部登入，停用的帳號既有登入立即失效。
    /// </summary>
    /// <param name="userId">要修改的帳號。</param>
    /// <param name="isActive">true 為啟用。</param>
    /// <param name="actorId">執行操作的登入者。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>修改結果。</returns>
    public async Task<SetUserActiveOutcome> SetActiveAsync(long userId, bool isActive, long actorId, CancellationToken cancellationToken)
    {
        if (userId == actorId && !isActive)
        {
            return SetUserActiveOutcome.CannotDeactivateSelf;
        }

        var user = await repository.FindByIdAsync(userId, cancellationToken);
        if (user is null)
        {
            return SetUserActiveOutcome.NotFound;
        }

        if (user.IsActive != isActive)
        {
            // 帳號狀態與撤銷 refresh token 要一起成功：只改了狀態卻沒撤銷，停用的帳號還能用 refresh token 換發
            await unitOfWork.ExecuteAsync(async () =>
            {
                user.IsActive = isActive;
                user.AuthVersion++;
                await repository.SaveChangesAsync(cancellationToken);
                await refreshTokens.RevokeAllForUserAsync(user.Id, timeProvider.GetUtcNow().UtcDateTime, cancellationToken);
                return true;
            }, cancellationToken);
        }

        return SetUserActiveOutcome.Updated;
    }

    /// <summary>電子郵件不分大小寫，統一以小寫儲存與比對。</summary>
    private static string NormalizeEmail(string email) => email.Trim().ToLowerInvariant();

    /// <summary>轉成登入者契約。</summary>
    private static CurrentUserResponse ToCurrentUser(UserEntity user) =>
        new(user.Id, user.Email, user.DisplayName, user.Role, [.. AppRoles.PermissionsOf(user.Role).Order(StringComparer.Ordinal)]);

    /// <summary>轉成帳號清單契約。</summary>
    private static UserResponse ToResponse(UserEntity user) =>
        new(user.Id, user.Email, user.DisplayName, user.Role, user.IsActive, user.CreatedAt);
}

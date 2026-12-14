using System.Globalization;
using Microsoft.AspNetCore.Identity;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Infrastructure.Transactions;
using {{projectName.pascal}}.Api.Modules.Accounts.Data;
using {{projectName.pascal}}.Api.Modules.Audit;

namespace {{projectName.pascal}}.Api.Modules.Accounts;

/// <summary>
/// 員工帳號的業務規則：帳密驗證與鎖定、帳號管理、登入是否仍有效。不碰 HTTP；token 的簽發與換發在 <see cref="AuthSessionService"/>。
/// </summary>
/// <param name="repository">帳號資料來源。</param>
/// <param name="passwordHasher">密碼雜湊（PBKDF2，含鹽與版本）。</param>
/// <param name="timeProvider">時間來源，測試時可替換。</param>
/// <param name="refreshTokens">refresh token 資料來源：確認登入是否仍有效，帳號停用時撤銷全部登入。</param>
/// <param name="unitOfWork">交易；帳號狀態、token 撤銷與稽核紀錄一起提交或一起還原。</param>
/// <param name="access">有效權限，回傳給前端決定要顯示哪些功能。</param>
/// <param name="gates">模組對登入的額外限制（例如租戶停用）。</param>
/// <param name="audit">稽核紀錄。</param>
public sealed class AccountsService(
    IUserRepository repository,
    IPasswordHasher<UserEntity> passwordHasher,
    TimeProvider timeProvider,
    IRefreshTokenRepository refreshTokens,
    IUnitOfWork unitOfWork,
    IAccessEvaluator access,
    IEnumerable<IAccountGate> gates,
    IAuditTrail audit) : IUserSessionValidator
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
    private static readonly UserEntity _timingPlaceholder = new() { Email = string.Empty, DisplayName = string.Empty, PasswordHash = string.Empty };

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

        if (!await AllowedAsync(user.Id, cancellationToken))
        {
            // 模組的限制（例如所屬租戶已停用）與帳密錯誤回應相同，不透露帳號狀態
            return new LoginResult(LoginOutcome.InvalidCredentials);
        }

        user.FailedLoginCount = 0;
        user.LockedUntil = null;
        if (verification == PasswordVerificationResult.SuccessRehashNeeded)
        {
            // 雜湊演算法或強度升級後，於使用者下次登入時換成新格式
            user.PasswordHash = passwordHasher.HashPassword(user, request.Password);
        }

        await repository.SaveChangesAsync(cancellationToken);
        return await ToCurrentUserAsync(user, cancellationToken) is { } current
            ? new LoginResult(LoginOutcome.Succeeded, current, user.AuthVersion)
            : new LoginResult(LoginOutcome.InvalidCredentials);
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
        return user is { IsActive: true } ? await ToCurrentUserAsync(user, cancellationToken) : null;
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
        if (user is not { IsActive: true } || !await AllowedAsync(user.Id, cancellationToken))
        {
            return null;
        }

        return await ToCurrentUserAsync(user, cancellationToken) is { } current ? new SessionUser(current, user.AuthVersion) : null;
    }

    /// <inheritdoc />
    public async Task<bool> IsValidAsync(long userId, int authVersion, Guid sessionId, CancellationToken cancellationToken)
    {
        var user = await repository.FindForSessionAsync(userId, cancellationToken);
        return user is { IsActive: true }
            && user.AuthVersion == authVersion
            && await refreshTokens.IsFamilyActiveAsync(sessionId, timeProvider.GetUtcNow().UtcDateTime, cancellationToken)
            && await AllowedAsync(user.Id, cancellationToken);
    }

    /// <summary>
    /// 依列表條件查詢目前租戶的員工帳號。
    /// </summary>
    /// <param name="query">列表條件（關鍵字比對電子郵件與顯示名稱）。</param>
    /// <param name="cancellationToken">要求取消時停止查詢。</param>
    /// <returns>這一頁的帳號與總筆數。</returns>
    public async Task<PagedResult<UserResponse>> ListUsersAsync(ListQuery query, CancellationToken cancellationToken) =>
        (await repository.ListAsync(query, cancellationToken)).Map(row => ToResponse(row.User, row.RoleName));

    /// <summary>
    /// 新增員工帳號；API 與建立管理員指令共用，規則只寫在這裡。能否指派這個角色與資料範圍由權限模組在呼叫前檢查。
    /// </summary>
    /// <param name="request">帳號內容。</param>
    /// <param name="actor">執行操作的登入者；建立管理員指令為 null（稽核紀錄記為系統）。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>新增結果。</returns>
    public async Task<CreateUserResult> CreateUserAsync(CreateUserRequest request, Actor? actor, CancellationToken cancellationToken)
    {
        var roleName = request.RoleId is { } roleId ? await repository.RoleNameAsync(roleId, cancellationToken) : null;
        if (request.RoleId is not null && roleName is null)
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
            RoleId = request.RoleId,
            DataScope = request.DataScope,
        };
        user.PasswordHash = passwordHasher.HashPassword(user, request.Password);
        return await unitOfWork.ExecuteAsync(async () =>
        {
            if (!await repository.AddAsync(user, cancellationToken))
            {
                return new CreateUserResult(CreateUserOutcome.EmailTaken);
            }

            audit.Record(new AuditEntry(actor, "user.create", "user", user.Id.ToString(CultureInfo.InvariantCulture), $"新增帳號 {user.Email}",
                After: new { user.Email, user.DisplayName, user.RoleId, user.DataScope }));
            await repository.SaveChangesAsync(cancellationToken);
            return new CreateUserResult(CreateUserOutcome.Created, ToResponse(user, roleName));
        }, cancellationToken);
    }

    /// <summary>
    /// 啟用或停用帳號；狀態改變時遞增授權版本並撤銷全部登入，停用的帳號既有登入立即失效。
    /// </summary>
    /// <param name="userId">要修改的帳號。</param>
    /// <param name="isActive">true 為啟用。</param>
    /// <param name="actor">執行操作的登入者。</param>
    /// <param name="cancellationToken">要求取消時停止。</param>
    /// <returns>修改結果。</returns>
    public async Task<SetUserActiveOutcome> SetActiveAsync(long userId, bool isActive, Actor actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        if (userId == actor.UserId && !isActive)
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
                audit.Record(new AuditEntry(actor, isActive ? "user.activate" : "user.deactivate", "user", user.Id.ToString(CultureInfo.InvariantCulture),
                    $"{(isActive ? "啟用" : "停用")}帳號 {user.Email}"));
                await repository.SaveChangesAsync(cancellationToken);
                await refreshTokens.RevokeAllForUserAsync(user.Id, timeProvider.GetUtcNow().UtcDateTime, cancellationToken);
                return true;
            }, cancellationToken);
        }

        return SetUserActiveOutcome.Updated;
    }

    /// <summary>電子郵件不分大小寫，統一以小寫儲存與比對。</summary>
    private static string NormalizeEmail(string email) => email.Trim().ToLowerInvariant();

    /// <summary>所有模組的登入限制都允許時為 true。</summary>
    private async Task<bool> AllowedAsync(long userId, CancellationToken cancellationToken)
    {
        foreach (var gate in gates)
        {
            if (!await gate.AllowsAsync(userId, cancellationToken))
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>轉成登入者契約，附上目前的有效權限；帳號已失效時為 null。</summary>
    private async Task<CurrentUserResponse?> ToCurrentUserAsync(UserEntity user, CancellationToken cancellationToken) =>
        await access.GetAsync(user.Id, cancellationToken) is { } current
            ? new(user.Id, user.Email, user.DisplayName, current.RoleName, current.DataScope, [.. current.Permissions.Order(StringComparer.Ordinal)], current.IsPlatform)
            : null;

    /// <summary>轉成帳號清單契約。</summary>
    private static UserResponse ToResponse(UserEntity user, string? roleName) =>
        new(user.Id, user.Email, user.DisplayName, user.RoleId, roleName, user.DataScope, user.IsActive, user.CreatedAt);
}

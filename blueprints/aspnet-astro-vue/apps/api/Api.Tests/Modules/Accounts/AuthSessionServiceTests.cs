using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Logging;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Modules.Accounts;
using {{projectName.pascal}}.Api.Modules.Accounts.Data;

namespace {{projectName.pascal}}.Api.Tests.Modules.Accounts;

/// <summary>
/// 驗證登入狀態的簽發與維持：登入、換發（輪替）、重複使用偵測與寬限、到期、帳號停用、登出。
/// </summary>
public sealed class AuthSessionServiceTests
{
    private const string Password = "correct horse battery";

    private readonly TestClock _clock = new();
    private readonly FakeRefreshTokenRepository _tokens = new();
    private readonly RecordingIssuer _issuer = new();
    private readonly RecordingLogger _logger = new();
    private readonly AccountsService _accounts;
    private readonly AuthSessionService _sessions;
    private readonly List<UserEntity> _users = [];

    public AuthSessionServiceTests()
    {
        _accounts = new AccountsService(new InMemoryUsers(_users), new PasswordHasher<UserEntity>(), _clock, _tokens, new ImmediateUnitOfWork());
        var settings = new AuthSettings("unit-test-signing-key-0123456789-abcdef-0123456789", 15, 14, 10, "issuer", "audience", [], 10, 60);
        _sessions = new AuthSessionService(_accounts, _tokens, _issuer, settings, new ImmediateUnitOfWork(), _clock, _logger);
    }

    [Fact]
    public async Task LoginAsync_IssuesBothTokensAndStoresOnlyTheRefreshTokenHash()
    {
        var user = await CreateUserAsync();

        var result = await _sessions.LoginAsync(new LoginRequest("staff@example.com", Password), TestContext.Current.CancellationToken);

        var issued = result.Issued!;
        Assert.Equal(LoginOutcome.Succeeded, result.Outcome);
        Assert.Equal("access-1", issued.Session.AccessToken);
        Assert.Equal(user.Id, issued.Session.User.Id);
        var stored = Assert.Single(_tokens.Tokens);
        Assert.Equal(RefreshTokenCodec.Hash(issued.RefreshToken), stored.TokenHash);
        Assert.NotEqual(issued.RefreshToken, stored.TokenHash);
        Assert.Equal(_clock.GetUtcNow().AddDays(14), issued.RefreshExpiresAt);
        Assert.Equal(_clock.GetUtcNow().UtcDateTime.AddDays(14), stored.ExpiresAt);
        Assert.Equal(stored.FamilyId, _issuer.Subjects.Single().SessionId);
        Assert.Equal(_users.Single(candidate => candidate.Id == user.Id).AuthVersion, _issuer.Subjects.Single().AuthVersion);
        Assert.Equal(AppRoles.Staff, _issuer.Subjects.Single().Role);
    }

    [Fact]
    public async Task LoginAsync_WrongPasswordIssuesNothing()
    {
        await CreateUserAsync();

        var result = await _sessions.LoginAsync(new LoginRequest("staff@example.com", "wrong password!!"), TestContext.Current.CancellationToken);

        Assert.Equal(LoginOutcome.InvalidCredentials, result.Outcome);
        Assert.Null(result.Issued);
        Assert.Empty(_tokens.Tokens);
        Assert.Empty(_issuer.Subjects);
    }

    [Fact]
    public async Task RefreshAsync_RotatesTheTokenWithinTheSameLoginAndRecalculatesTheExpiry()
    {
        await CreateUserAsync();
        var login = (await LoginAsync()).Issued!;
        _clock.Advance(TimeSpan.FromDays(3));

        var refreshed = await _sessions.RefreshAsync(login.RefreshToken, TestContext.Current.CancellationToken);

        Assert.Equal(RefreshOutcome.Succeeded, refreshed.Outcome);
        Assert.NotEqual(login.RefreshToken, refreshed.Issued!.RefreshToken);
        Assert.Equal("access-2", refreshed.Issued.Session.AccessToken);
        Assert.Equal(_clock.GetUtcNow().AddDays(14), refreshed.Issued.RefreshExpiresAt);
        Assert.Equal(2, _tokens.Tokens.Count);
        var old = _tokens.Tokens[0];
        var fresh = _tokens.Tokens[1];
        Assert.NotNull(old.UsedAt);
        Assert.Null(old.RevokedAt);
        Assert.Null(fresh.UsedAt);
        Assert.Equal(old.FamilyId, fresh.FamilyId);
        Assert.Equal(RefreshTokenCodec.Hash(refreshed.Issued.RefreshToken), fresh.TokenHash);
    }

    [Fact]
    public async Task RefreshAsync_TheNewTokenKeepsWorkingAcrossManyRotations()
    {
        await CreateUserAsync();
        var token = (await LoginAsync()).Issued!.RefreshToken;

        for (var round = 0; round < 5; round++)
        {
            _clock.Advance(TimeSpan.FromMinutes(20));
            var result = await _sessions.RefreshAsync(token, TestContext.Current.CancellationToken);
            Assert.Equal(RefreshOutcome.Succeeded, result.Outcome);
            token = result.Issued!.RefreshToken;
        }

        Assert.Equal(6, _tokens.Tokens.Count);
        Assert.Single(_tokens.Tokens.Select(item => item.FamilyId).Distinct());
    }

    [Fact]
    public async Task RefreshAsync_ReusingAnOldTokenWithinTheGraceWindowOnlyAsksToRetry()
    {
        await CreateUserAsync();
        var login = (await LoginAsync()).Issued!;
        var newest = (await _sessions.RefreshAsync(login.RefreshToken, TestContext.Current.CancellationToken)).Issued!;
        _clock.Advance(TimeSpan.FromSeconds(5));

        var again = await _sessions.RefreshAsync(login.RefreshToken, TestContext.Current.CancellationToken);

        Assert.Equal(RefreshOutcome.Retry, again.Outcome);
        Assert.Null(again.Issued);
        Assert.All(_tokens.Tokens, token => Assert.Null(token.RevokedAt));
        Assert.Empty(_logger.Warnings);
        Assert.Equal(RefreshOutcome.Succeeded, (await _sessions.RefreshAsync(newest.RefreshToken, TestContext.Current.CancellationToken)).Outcome);
    }

    [Fact]
    public async Task RefreshAsync_ReusingAnOldTokenAfterTheGraceWindowRevokesTheWholeLoginAndIsLogged()
    {
        var user = await CreateUserAsync();
        var login = (await LoginAsync()).Issued!;
        var newest = (await _sessions.RefreshAsync(login.RefreshToken, TestContext.Current.CancellationToken)).Issued!;
        _clock.Advance(TimeSpan.FromSeconds(11));

        var stolen = await _sessions.RefreshAsync(login.RefreshToken, TestContext.Current.CancellationToken);

        Assert.Equal(RefreshOutcome.Invalid, stolen.Outcome);
        Assert.All(_tokens.Tokens, token => Assert.NotNull(token.RevokedAt));
        Assert.Equal(RefreshOutcome.Invalid, (await _sessions.RefreshAsync(newest.RefreshToken, TestContext.Current.CancellationToken)).Outcome);
        var warning = Assert.Single(_logger.Warnings);
        Assert.Contains(user.Id.ToString(System.Globalization.CultureInfo.InvariantCulture), warning);
        Assert.DoesNotContain(login.RefreshToken, warning);
        Assert.DoesNotContain(newest.RefreshToken, warning);
    }

    [Fact]
    public async Task RefreshAsync_ReusingOneLoginDoesNotAffectAnotherLoginOfTheSameUser()
    {
        await CreateUserAsync();
        var laptop = (await LoginAsync()).Issued!;
        var phone = (await LoginAsync()).Issued!;
        await _sessions.RefreshAsync(laptop.RefreshToken, TestContext.Current.CancellationToken);
        _clock.Advance(TimeSpan.FromSeconds(11));

        await _sessions.RefreshAsync(laptop.RefreshToken, TestContext.Current.CancellationToken);

        Assert.Equal(RefreshOutcome.Succeeded, (await _sessions.RefreshAsync(phone.RefreshToken, TestContext.Current.CancellationToken)).Outcome);
    }

    [Fact]
    public async Task RefreshAsync_RejectsUnknownExpiredAndRevokedTokens()
    {
        await CreateUserAsync();
        var login = (await LoginAsync()).Issued!;

        Assert.Equal(RefreshOutcome.Invalid, (await _sessions.RefreshAsync("not-a-real-token", TestContext.Current.CancellationToken)).Outcome);

        _clock.Advance(TimeSpan.FromDays(15));
        Assert.Equal(RefreshOutcome.Invalid, (await _sessions.RefreshAsync(login.RefreshToken, TestContext.Current.CancellationToken)).Outcome);

        var second = (await LoginAsync()).Issued!;
        await _sessions.LogoutAsync(second.RefreshToken, TestContext.Current.CancellationToken);
        Assert.Equal(RefreshOutcome.Invalid, (await _sessions.RefreshAsync(second.RefreshToken, TestContext.Current.CancellationToken)).Outcome);
    }

    [Fact]
    public async Task RefreshAsync_RejectsDeactivatedUsersAndRevokesTheLogin()
    {
        var user = await CreateUserAsync();
        var admin = await CreateUserAsync("admin@example.com", AppRoles.Admin);
        var login = (await LoginAsync()).Issued!;

        await _accounts.SetActiveAsync(user.Id, isActive: false, actorId: admin.Id, TestContext.Current.CancellationToken);

        Assert.Equal(RefreshOutcome.Invalid, (await _sessions.RefreshAsync(login.RefreshToken, TestContext.Current.CancellationToken)).Outcome);
        Assert.All(_tokens.Tokens.Where(token => token.UserId == user.Id), token => Assert.NotNull(token.RevokedAt));
    }

    [Fact]
    public async Task RefreshAsync_WhenAnotherRequestWonTheRaceItAsksToRetryAndIssuesNothing()
    {
        await CreateUserAsync();
        var login = (await LoginAsync()).Issued!;
        _tokens.LoseTheRace = true;

        var result = await _sessions.RefreshAsync(login.RefreshToken, TestContext.Current.CancellationToken);

        Assert.Equal(RefreshOutcome.Retry, result.Outcome);
        Assert.Single(_tokens.Tokens);
        Assert.Single(_issuer.Subjects);
    }

    [Fact]
    public async Task RefreshAsync_NewTokensCarryTheCurrentAuthVersionAndRole()
    {
        var user = await CreateUserAsync();
        var login = (await LoginAsync()).Issued!;
        var stored = _users.Single(candidate => candidate.Id == user.Id);
        stored.AuthVersion = 7;
        stored.Role = AppRoles.Admin;

        var refreshed = await _sessions.RefreshAsync(login.RefreshToken, TestContext.Current.CancellationToken);

        Assert.Equal(7, _issuer.Subjects.Last().AuthVersion);
        Assert.Equal(AppRoles.Admin, refreshed.Issued!.Session.User.Role);
        Assert.Contains(Permissions.UserRead, refreshed.Issued.Session.User.Permissions);
    }

    [Fact]
    public async Task LogoutAsync_RevokesTheWholeLoginAndIgnoresUnknownTokens()
    {
        await CreateUserAsync();
        var login = (await LoginAsync()).Issued!;
        var other = (await LoginAsync()).Issued!;
        await _sessions.RefreshAsync(login.RefreshToken, TestContext.Current.CancellationToken);

        await _sessions.LogoutAsync(login.RefreshToken, TestContext.Current.CancellationToken);
        await _sessions.LogoutAsync("never-issued", TestContext.Current.CancellationToken);

        var family = _tokens.Tokens[0].FamilyId;
        Assert.All(_tokens.Tokens.Where(token => token.FamilyId == family), token => Assert.NotNull(token.RevokedAt));
        Assert.Null(_tokens.Tokens.Single(token => token.TokenHash == RefreshTokenCodec.Hash(other.RefreshToken)).RevokedAt);
        Assert.False(await _tokens.IsFamilyActiveAsync(family, _clock.GetUtcNow().UtcDateTime, TestContext.Current.CancellationToken));
    }

    private Task<LoginSessionResult> LoginAsync() => _sessions.LoginAsync(new LoginRequest("staff@example.com", Password), TestContext.Current.CancellationToken);

    private async Task<UserResponse> CreateUserAsync(string email = "staff@example.com", string role = AppRoles.Staff)
    {
        var result = await _accounts.CreateUserAsync(new CreateUserRequest(email, "測試", role, Password), TestContext.Current.CancellationToken);
        return result.User!;
    }

    /// <summary>記下每次發行的登入者資料，回傳依序編號的假 access token。</summary>
    private sealed class RecordingIssuer : IAccessTokenIssuer
    {
        public List<AccessTokenSubject> Subjects { get; } = [];

        public IssuedAccessToken Issue(AccessTokenSubject subject)
        {
            Subjects.Add(subject);
            return new IssuedAccessToken($"access-{Subjects.Count}", DateTimeOffset.UtcNow.AddMinutes(15));
        }
    }

    /// <summary>記下警告等級的紀錄訊息，用來確認盜用偵測有留下紀錄、而且紀錄不含 token。</summary>
    private sealed class RecordingLogger : ILogger<AuthSessionService>
    {
        public List<string> Warnings { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (logLevel == LogLevel.Warning)
            {
                Warnings.Add(formatter(state, exception));
            }
        }
    }

    /// <summary>以記憶體清單模擬帳號資料表。</summary>
    private sealed class InMemoryUsers(List<UserEntity> users) : IUserRepository
    {
        public Task<UserEntity?> FindByEmailAsync(string email, CancellationToken cancellationToken) =>
            Task.FromResult(users.SingleOrDefault(user => user.Email == email));

        public Task<UserEntity?> FindByIdAsync(long id, CancellationToken cancellationToken) =>
            Task.FromResult(users.SingleOrDefault(user => user.Id == id));

        public Task<UserEntity?> FindForSessionAsync(long id, CancellationToken cancellationToken) =>
            Task.FromResult(users.SingleOrDefault(user => user.Id == id));

        public Task<IReadOnlyList<UserEntity>> ListAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<UserEntity>>([.. users]);

        public Task<bool> AddAsync(UserEntity user, CancellationToken cancellationToken)
        {
            user.Id = users.Count + 1;
            users.Add(user);
            return Task.FromResult(true);
        }

        public Task SaveChangesAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    }
}

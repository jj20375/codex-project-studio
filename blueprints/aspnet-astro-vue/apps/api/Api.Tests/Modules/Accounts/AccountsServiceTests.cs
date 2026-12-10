using Microsoft.AspNetCore.Identity;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Modules.Accounts;
using {{projectName.pascal}}.Api.Modules.Accounts.Data;

namespace {{projectName.pascal}}.Api.Tests.Modules.Accounts;

/// <summary>
/// 驗證帳號 Service 的登入、鎖定、帳號管理與登入有效性規則。
/// </summary>
public sealed class AccountsServiceTests
{
    private const string Password = "correct horse battery";

    private readonly List<UserEntity> _users = [];
    private readonly FakeRefreshTokenRepository _tokens = new();
    private readonly MutableTimeProvider _time = new(new DateTimeOffset(2026, 1, 2, 3, 4, 5, TimeSpan.Zero));
    private readonly RecordingAuditTrail _audit = new();
    private readonly SwitchableGate _gate = new();
    private readonly AccountsService _service;

    public AccountsServiceTests() => _service = new AccountsService(
        new InMemoryUsers(_users), new PasswordHasher<UserEntity>(), _time, _tokens, new ImmediateUnitOfWork(), new FakeAccessEvaluator(_users), [_gate], _audit);

    /// <summary>與資料表同步的帳號清單。</summary>
    private List<UserEntity> Users => _users;

    [Fact]
    public async Task CreateUserAsync_NormalizesEmailAndHashesPassword()
    {
        var result = await CreateAsync(" Admin@Example.COM ");

        Assert.Equal(CreateUserOutcome.Created, result.Outcome);
        var user = Assert.Single(Users);
        Assert.Equal("admin@example.com", user.Email);
        Assert.NotEqual(Password, user.PasswordHash);
        Assert.Equal(1, user.AuthVersion);
    }

    [Theory]
    [InlineData("admin@example.com", TestRoles.Admin, Password, CreateUserOutcome.EmailTaken)]
    [InlineData("new@example.com", 99L, Password, CreateUserOutcome.UnknownRole)]
    [InlineData("new@example.com", TestRoles.Staff, "short", CreateUserOutcome.InvalidPassword)]
    public async Task CreateUserAsync_RejectsInvalidRequests(string email, long role, string password, CreateUserOutcome expected)
    {
        await CreateAsync("ADMIN@example.com");

        var result = await _service.CreateUserAsync(new CreateUserRequest(email, "員工", password, role), null, TestContext.Current.CancellationToken);

        Assert.Equal(expected, result.Outcome);
        Assert.Single(Users);
    }

    [Fact]
    public async Task LoginAsync_SucceedsWithPermissionsOfRole()
    {
        await CreateAsync("admin@example.com");

        var result = await _service.LoginAsync(new LoginRequest("ADMIN@example.com", Password), TestContext.Current.CancellationToken);

        Assert.Equal(LoginOutcome.Succeeded, result.Outcome);
        Assert.Equal(Users[0].AuthVersion, result.AuthVersion);
        Assert.Contains(Permissions.UserRead, result.User!.Permissions);
    }

    [Theory]
    [InlineData("nobody@example.com", Password)]
    [InlineData("admin@example.com", "wrong password!!")]
    public async Task LoginAsync_RejectsUnknownEmailAndWrongPasswordTheSameWay(string email, string password)
    {
        await CreateAsync("admin@example.com");

        var result = await _service.LoginAsync(new LoginRequest(email, password), TestContext.Current.CancellationToken);

        Assert.Equal(new LoginResult(LoginOutcome.InvalidCredentials), result);
    }

    [Fact]
    public async Task LoginAsync_LocksAfterRepeatedFailuresUntilLockoutEnds()
    {
        await CreateAsync("admin@example.com");
        var wrong = new LoginRequest("admin@example.com", "wrong password!!");
        for (var attempt = 1; attempt < AccountsService.MaxFailedLogins; attempt++)
        {
            Assert.Equal(LoginOutcome.InvalidCredentials, (await _service.LoginAsync(wrong, TestContext.Current.CancellationToken)).Outcome);
        }

        Assert.Equal(LoginOutcome.LockedOut, (await _service.LoginAsync(wrong, TestContext.Current.CancellationToken)).Outcome);
        var correct = new LoginRequest("admin@example.com", Password);
        Assert.Equal(LoginOutcome.LockedOut, (await _service.LoginAsync(correct, TestContext.Current.CancellationToken)).Outcome);

        _time.Advance(AccountsService.LockoutDuration);
        Assert.Equal(LoginOutcome.Succeeded, (await _service.LoginAsync(correct, TestContext.Current.CancellationToken)).Outcome);
        Assert.Null(Users[0].LockedUntil);
    }

    [Fact]
    public async Task SetActiveAsync_DeactivationInvalidatesSessionAndBlocksLogin()
    {
        await CreateAsync("admin@example.com");
        var staff = (await CreateAsync("staff@example.com", TestRoles.Staff)).User!;
        var login = await _service.LoginAsync(new LoginRequest("staff@example.com", Password), TestContext.Current.CancellationToken);
        var session = StartSession(staff.Id);
        Assert.True(await _service.IsValidAsync(staff.Id, login.AuthVersion!.Value, session, TestContext.Current.CancellationToken));

        var outcome = await _service.SetActiveAsync(staff.Id, isActive: false, new Actor(Users[0].Id, "管理員"), TestContext.Current.CancellationToken);

        Assert.Equal(SetUserActiveOutcome.Updated, outcome);
        Assert.False(await _service.IsValidAsync(staff.Id, login.AuthVersion!.Value, session, TestContext.Current.CancellationToken));
        Assert.All(_tokens.Tokens, token => Assert.NotNull(token.RevokedAt));
        Assert.Equal(login.AuthVersion + 1, Users[1].AuthVersion);
        Assert.Equal(LoginOutcome.InvalidCredentials, (await _service.LoginAsync(new LoginRequest("staff@example.com", Password), TestContext.Current.CancellationToken)).Outcome);
    }

    [Fact]
    public async Task IsValidAsync_RequiresTheSameAuthVersionAndAnActiveLogin()
    {
        var user = (await CreateAsync("admin@example.com")).User!;
        var session = StartSession(user.Id);

        Assert.True(await _service.IsValidAsync(user.Id, 1, session, TestContext.Current.CancellationToken));
        Assert.False(await _service.IsValidAsync(user.Id, 2, session, TestContext.Current.CancellationToken));
        Assert.False(await _service.IsValidAsync(user.Id, 1, Guid.NewGuid(), TestContext.Current.CancellationToken));
        Assert.False(await _service.IsValidAsync(999, 1, session, TestContext.Current.CancellationToken));

        _time.Advance(TimeSpan.FromDays(2));
        Assert.False(await _service.IsValidAsync(user.Id, 1, session, TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task SetActiveAsync_ReactivatingBumpsTheVersionAgainSoOldTokensStayDead()
    {
        await CreateAsync("admin@example.com");
        var staff = (await CreateAsync("staff@example.com", TestRoles.Staff)).User!;
        var admin = Users[0];

        await _service.SetActiveAsync(staff.Id, isActive: false, new Actor(admin.Id, "管理員"), TestContext.Current.CancellationToken);
        await _service.SetActiveAsync(staff.Id, isActive: true, new Actor(admin.Id, "管理員"), TestContext.Current.CancellationToken);

        Assert.Equal(3, Users[1].AuthVersion);
        Assert.True(Users[1].IsActive);
    }

    [Fact]
    public async Task GetSessionUserAsync_OnlyReturnsActiveUsersWithTheirCurrentVersion()
    {
        await CreateAsync("admin@example.com");
        var staff = (await CreateAsync("staff@example.com", TestRoles.Staff)).User!;
        Users[1].AuthVersion = 5;

        var current = await _service.GetSessionUserAsync(staff.Id, TestContext.Current.CancellationToken);
        Users[1].IsActive = false;

        Assert.Equal((staff.Id, 5), (current!.User.Id, current.AuthVersion));
        Assert.Null(await _service.GetSessionUserAsync(staff.Id, TestContext.Current.CancellationToken));
        Assert.Null(await _service.GetSessionUserAsync(999, TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task SetActiveAsync_CannotDeactivateSelf()
    {
        var admin = (await CreateAsync("admin@example.com")).User!;

        var outcome = await _service.SetActiveAsync(admin.Id, isActive: false, new Actor(admin.Id, "管理員"), TestContext.Current.CancellationToken);

        Assert.Equal(SetUserActiveOutcome.CannotDeactivateSelf, outcome);
        Assert.True(Users[0].IsActive);
    }

    [Fact]
    public async Task LoginAsync_ModuleGateBlocksLoginRefreshAndExistingSessions()
    {
        var user = (await CreateAsync("admin@example.com")).User!;
        var session = StartSession(user.Id);
        _gate.Blocked.Add(user.Id);

        var login = await _service.LoginAsync(new LoginRequest("admin@example.com", Password), TestContext.Current.CancellationToken);

        Assert.Equal(LoginOutcome.InvalidCredentials, login.Outcome);
        Assert.Null(await _service.GetSessionUserAsync(user.Id, TestContext.Current.CancellationToken));
        Assert.False(await _service.IsValidAsync(user.Id, 1, session, TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task CreateUserAndSetActive_WriteAuditEntriesWithoutSecrets()
    {
        await CreateAsync("admin@example.com");
        var staff = (await CreateAsync("staff@example.com", TestRoles.Staff)).User!;

        await _service.SetActiveAsync(staff.Id, isActive: false, new Actor(Users[0].Id, "管理員"), TestContext.Current.CancellationToken);

        Assert.Equal(["user.create", "user.create", "user.deactivate"], _audit.Entries.Select(entry => entry.Action));
        Assert.Null(_audit.Entries[0].Actor);
        Assert.Equal("管理員", _audit.Entries[2].Actor!.Name);
        Assert.DoesNotContain(_audit.Entries, entry => entry.After?.ToString()?.Contains(Password, StringComparison.Ordinal) == true);
    }

    /// <summary>為帳號建立一次登入（一個一天後到期的 refresh token），回傳登入識別碼。</summary>
    private Guid StartSession(long userId)
    {
        var family = Guid.NewGuid();
        _tokens.Tokens.Add(new RefreshTokenEntity
        {
            Id = _tokens.Tokens.Count + 1,
            UserId = userId,
            FamilyId = family,
            TokenHash = Guid.NewGuid().ToString("N"),
            CreatedAt = _time.GetUtcNow().UtcDateTime,
            ExpiresAt = _time.GetUtcNow().UtcDateTime.AddDays(1),
        });
        return family;
    }

    private Task<CreateUserResult> CreateAsync(string email, long role = TestRoles.Admin) =>
        _service.CreateUserAsync(new CreateUserRequest(email, "測試帳號", Password, role), null, TestContext.Current.CancellationToken);

    /// <summary>可以快轉的時間，用來測試鎖定到期。</summary>
    private sealed class MutableTimeProvider(DateTimeOffset now) : TimeProvider
    {
        private DateTimeOffset _current = now;

        public void Advance(TimeSpan duration) => _current += duration;

        public override DateTimeOffset GetUtcNow() => _current;
    }
}

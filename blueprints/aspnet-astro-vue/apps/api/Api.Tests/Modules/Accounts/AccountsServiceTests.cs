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

    private readonly FakeUserRepository _repository = new();
    private readonly MutableTimeProvider _time = new(new DateTimeOffset(2026, 1, 2, 3, 4, 5, TimeSpan.Zero));
    private readonly AccountsService _service;

    public AccountsServiceTests() => _service = new AccountsService(_repository, new PasswordHasher<UserEntity>(), _time);

    [Fact]
    public async Task CreateUserAsync_NormalizesEmailAndHashesPassword()
    {
        var result = await CreateAsync(" Admin@Example.COM ");

        Assert.Equal(CreateUserOutcome.Created, result.Outcome);
        var user = Assert.Single(_repository.Users);
        Assert.Equal("admin@example.com", user.Email);
        Assert.NotEqual(Password, user.PasswordHash);
        Assert.False(string.IsNullOrEmpty(user.SecurityStamp));
    }

    [Theory]
    [InlineData("admin@example.com", AppRoles.Admin, Password, CreateUserOutcome.EmailTaken)]
    [InlineData("new@example.com", "owner", Password, CreateUserOutcome.UnknownRole)]
    [InlineData("new@example.com", AppRoles.Staff, "short", CreateUserOutcome.InvalidPassword)]
    public async Task CreateUserAsync_RejectsInvalidRequests(string email, string role, string password, CreateUserOutcome expected)
    {
        await CreateAsync("ADMIN@example.com");

        var result = await _service.CreateUserAsync(new CreateUserRequest(email, "員工", role, password), TestContext.Current.CancellationToken);

        Assert.Equal(expected, result.Outcome);
        Assert.Single(_repository.Users);
    }

    [Fact]
    public async Task LoginAsync_SucceedsWithPermissionsOfRole()
    {
        await CreateAsync("admin@example.com");

        var result = await _service.LoginAsync(new LoginRequest("ADMIN@example.com", Password), TestContext.Current.CancellationToken);

        Assert.Equal(LoginOutcome.Succeeded, result.Outcome);
        Assert.Equal(_repository.Users[0].SecurityStamp, result.SecurityStamp);
        Assert.Contains(Permissions.UsersManage, result.User!.Permissions);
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
        Assert.Null(_repository.Users[0].LockedUntil);
    }

    [Fact]
    public async Task SetActiveAsync_DeactivationInvalidatesSessionAndBlocksLogin()
    {
        await CreateAsync("admin@example.com");
        var staff = (await CreateAsync("staff@example.com", AppRoles.Staff)).User!;
        var login = await _service.LoginAsync(new LoginRequest("staff@example.com", Password), TestContext.Current.CancellationToken);
        Assert.True(await _service.IsValidAsync(staff.Id, login.SecurityStamp!, TestContext.Current.CancellationToken));

        var outcome = await _service.SetActiveAsync(staff.Id, isActive: false, actorId: _repository.Users[0].Id, TestContext.Current.CancellationToken);

        Assert.Equal(SetUserActiveOutcome.Updated, outcome);
        Assert.False(await _service.IsValidAsync(staff.Id, login.SecurityStamp!, TestContext.Current.CancellationToken));
        Assert.Equal(LoginOutcome.InvalidCredentials, (await _service.LoginAsync(new LoginRequest("staff@example.com", Password), TestContext.Current.CancellationToken)).Outcome);
    }

    [Fact]
    public async Task SetActiveAsync_CannotDeactivateSelf()
    {
        var admin = (await CreateAsync("admin@example.com")).User!;

        var outcome = await _service.SetActiveAsync(admin.Id, isActive: false, actorId: admin.Id, TestContext.Current.CancellationToken);

        Assert.Equal(SetUserActiveOutcome.CannotDeactivateSelf, outcome);
        Assert.True(_repository.Users[0].IsActive);
    }

    [Fact]
    public void AppRoles_AdminHasEveryPermissionAndUnknownRoleHasNone()
    {
        Assert.All(Permissions.All, permission => Assert.Contains(AppRoles.Admin, AppRoles.RolesWith(permission)));
        Assert.Empty(AppRoles.PermissionsOf("unknown"));
    }

    private Task<CreateUserResult> CreateAsync(string email, string role = AppRoles.Admin) =>
        _service.CreateUserAsync(new CreateUserRequest(email, "測試帳號", role, Password), TestContext.Current.CancellationToken);

    /// <summary>以記憶體清單模擬資料表，電子郵件唯一性與資料庫的唯一索引一致。</summary>
    private sealed class FakeUserRepository : IUserRepository
    {
        public List<UserEntity> Users { get; } = [];

        public Task<UserEntity?> FindByEmailAsync(string email, CancellationToken cancellationToken) =>
            Task.FromResult(Users.SingleOrDefault(user => user.Email == email));

        public Task<UserEntity?> FindByIdAsync(long id, CancellationToken cancellationToken) =>
            Task.FromResult(Users.SingleOrDefault(user => user.Id == id));

        public Task<IReadOnlyList<UserEntity>> ListAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<UserEntity>>([.. Users]);

        public Task<bool> AddAsync(UserEntity user, CancellationToken cancellationToken)
        {
            if (Users.Any(existing => existing.Email == user.Email))
            {
                return Task.FromResult(false);
            }

            user.Id = Users.Count + 1;
            Users.Add(user);
            return Task.FromResult(true);
        }

        public Task SaveChangesAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    }

    /// <summary>可以快轉的時間，用來測試鎖定到期。</summary>
    private sealed class MutableTimeProvider(DateTimeOffset now) : TimeProvider
    {
        private DateTimeOffset _current = now;

        public void Advance(TimeSpan duration) => _current += duration;

        public override DateTimeOffset GetUtcNow() => _current;
    }
}

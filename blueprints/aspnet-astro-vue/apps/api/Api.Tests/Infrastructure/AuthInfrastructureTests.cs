using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using {{projectName.pascal}}.Api.Infrastructure.Auth;

namespace {{projectName.pascal}}.Api.Tests.Infrastructure;

/// <summary>
/// 驗證登入基礎設施：設定的啟動檢查、refresh token 的產生與雜湊、access token 的發行內容、換發的請求來源檢查。
/// </summary>
public sealed class AuthInfrastructureTests
{
    private const string Key = "unit-test-signing-key-0123456789-abcdef-0123456789";

    private static readonly AuthSettings _settings = new(Key, 15, 14, 10, "issuer", "audience", ["https://app.example.com"], 10, 60);

    [Fact]
    public void Settings_AreReadWithDefaultsWhenOnlyTheKeyIsGiven()
    {
        var settings = AuthSettings.FromConfiguration(Config(("Auth:AccessTokenKey", Key)));

        Assert.Equal(Key, settings.AccessTokenKey);
        Assert.Equal(15, settings.AccessTokenMinutes);
        Assert.Equal(14, settings.RefreshTokenDays);
        Assert.Equal(10, settings.ReuseGraceSeconds);
        Assert.Equal(10, settings.LoginPermitLimit);
        Assert.Empty(settings.AllowedOrigins);
    }

    [Fact]
    public void Settings_ReadOverridesAndTrimTrailingSlashesOfOrigins()
    {
        var settings = AuthSettings.FromConfiguration(Config(
            ("Auth:AccessTokenKey", Key), ("Auth:AccessTokenMinutes", "5"), ("Auth:RefreshTokenDays", "7"),
            ("Auth:AllowedOrigins:0", "https://app.example.com/"), ("Auth:AllowedOrigins:1", "https://admin.example.com")));

        Assert.Equal(5, settings.AccessTokenMinutes);
        Assert.Equal(7, settings.RefreshTokenDays);
        Assert.Equal(["https://app.example.com", "https://admin.example.com"], settings.AllowedOrigins);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("too-short")]
    [InlineData("change-me-to-a-random-string-of-at-least-32-characters")]
    public void Settings_RefuseMissingShortOrExampleKeys(string? key)
    {
        var configuration = key is null ? Config() : Config(("Auth:AccessTokenKey", key));

        var error = Assert.Throws<InvalidOperationException>(() => AuthSettings.FromConfiguration(configuration));

        Assert.Contains("Auth__AccessTokenKey", error.Message);
        if (key is { Length: > 0 })
        {
            // 錯誤訊息不可回顯使用者填的金鑰內容
            Assert.DoesNotContain(key, error.Message.Replace("Auth__AccessTokenKey", string.Empty));
        }
    }

    [Theory]
    [InlineData("AccessTokenMinutes", "0")]
    [InlineData("AccessTokenMinutes", "500")]
    [InlineData("RefreshTokenDays", "0")]
    [InlineData("RefreshTokenDays", "365")]
    [InlineData("ReuseGraceSeconds", "-1")]
    [InlineData("LoginPermitLimit", "0")]
    public void Settings_RefuseOutOfRangeNumbers(string name, string value)
    {
        Assert.Throws<InvalidOperationException>(() => AuthSettings.FromConfiguration(Config(("Auth:AccessTokenKey", Key), ($"Auth:{name}", value))));
    }

    [Fact]
    public void RefreshTokenCodec_GeneratesUniqueUnpredictableTokensAndStoresOnlyTheirHash()
    {
        var tokens = Enumerable.Range(0, 50).Select(_ => RefreshTokenCodec.Generate()).ToList();

        Assert.Equal(50, tokens.Select(item => item.Token).Distinct().Count());
        Assert.All(tokens, item =>
        {
            Assert.Equal(43, item.Token.Length);
            Assert.Matches("^[A-Za-z0-9_-]+$", item.Token);
            Assert.Equal(64, item.Hash.Length);
            Assert.Matches("^[0-9a-f]+$", item.Hash);
            Assert.Equal(item.Hash, RefreshTokenCodec.Hash(item.Token));
            Assert.DoesNotContain(item.Token, item.Hash);
        });
    }

    [Fact]
    public void RefreshTokenCodec_HashIsDeterministicAndDiffersPerToken()
    {
        Assert.Equal(RefreshTokenCodec.Hash("abc"), RefreshTokenCodec.Hash("abc"));
        Assert.NotEqual(RefreshTokenCodec.Hash("abc"), RefreshTokenCodec.Hash("abd"));
        Assert.Equal("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", RefreshTokenCodec.Hash("abc"));
    }

    [Fact]
    public async Task AccessToken_CarriesIdentityRoleVersionAndSessionAndExpiresInTheConfiguredTime()
    {
        var clock = new TestClock();
        var issuer = new JwtAccessTokenIssuer(_settings, clock);
        var session = Guid.NewGuid();

        var issued = issuer.Issue(new AccessTokenSubject(7, "小明", AppRoles.Staff, AuthVersion: 3, session));

        Assert.Equal(clock.GetUtcNow().AddMinutes(15), issued.ExpiresAt);
        var result = await new JsonWebTokenHandler().ValidateTokenAsync(issued.Token, Parameters(clock));
        Assert.True(result.IsValid, result.Exception?.Message);
        var principal = new System.Security.Claims.ClaimsPrincipal(result.ClaimsIdentity);
        Assert.Equal(7, AuthClaims.UserId(principal));
        Assert.Equal("小明", result.ClaimsIdentity.FindFirst(AuthClaims.NameClaim)!.Value);
        Assert.Equal(AppRoles.Staff, result.ClaimsIdentity.FindFirst(AuthClaims.RoleClaim)!.Value);
        Assert.Equal(3, AuthClaims.AuthVersion(principal));
        Assert.Equal(session, AuthClaims.SessionId(principal));
    }

    [Fact]
    public async Task AccessToken_IsRejectedWhenExpiredTamperedOrSignedWithAnotherKey()
    {
        var clock = new TestClock();
        var issued = new JwtAccessTokenIssuer(_settings, clock).Issue(new AccessTokenSubject(1, "x", AppRoles.Staff, AuthVersion: 1, Guid.NewGuid()));
        var handler = new JsonWebTokenHandler();

        Assert.True((await handler.ValidateTokenAsync(issued.Token, Parameters(clock))).IsValid);

        var parts = issued.Token.Split('.');
        var tamperedPayload = Convert.ToBase64String(Encoding.UTF8.GetBytes("{\"sub\":\"999\",\"role\":\"admin\"}")).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        Assert.False((await handler.ValidateTokenAsync($"{parts[0]}.{tamperedPayload}.{parts[2]}", Parameters(clock))).IsValid);

        var otherKey = new AuthSettings("another-signing-key-0123456789-abcdef-0123456789", 15, 14, 10, "issuer", "audience", [], 10, 60);
        var forged = new JwtAccessTokenIssuer(otherKey, clock).Issue(new AccessTokenSubject(1, "x", AppRoles.Staff, AuthVersion: 1, Guid.NewGuid()));
        Assert.False((await handler.ValidateTokenAsync(forged.Token, Parameters(clock))).IsValid);

        clock.Advance(TimeSpan.FromMinutes(16));
        Assert.False((await handler.ValidateTokenAsync(issued.Token, Parameters(clock))).IsValid);
    }

    [Fact]
    public void Guard_RequiresTheCustomHeader()
    {
        Assert.False(RefreshRequestGuard.IsAllowed(Request(origin: null, header: null), _settings));
        Assert.False(RefreshRequestGuard.IsAllowed(Request(origin: null, header: " "), _settings));
        Assert.True(RefreshRequestGuard.IsAllowed(Request(origin: null, header: "fetch"), _settings));
    }

    [Theory]
    [InlineData("https://api.example.com", true)]
    [InlineData("https://api.example.com/", true)]
    [InlineData("https://app.example.com", true)]
    [InlineData("https://evil.example.net", false)]
    [InlineData("http://api.example.com", false)]
    [InlineData("https://app.example.com.evil.net", false)]
    public void Guard_AcceptsOnlyItsOwnOriginAndTheAllowedOnes(string origin, bool expected)
    {
        Assert.Equal(expected, RefreshRequestGuard.IsAllowed(Request(origin, header: "fetch"), _settings));
    }

    private static DefaultHttpRequestFixture Request(string? origin, string? header) => new(origin, header);

    private static IConfiguration Config(params (string Key, string? Value)[] values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values.Select(pair => new KeyValuePair<string, string?>(pair.Key, pair.Value))).Build();

    private static TokenValidationParameters Parameters(TimeProvider time) => new()
    {
        ValidIssuer = _settings.Issuer,
        ValidAudience = _settings.Audience,
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(Key)),
        ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
        ClockSkew = TimeSpan.Zero,
        NameClaimType = AuthClaims.NameClaim,
        RoleClaimType = AuthClaims.RoleClaim,
        LifetimeValidator = (notBefore, expires, _, _) => (notBefore is null || notBefore <= time.GetUtcNow().UtcDateTime) && expires is { } end && end > time.GetUtcNow().UtcDateTime,
    };

    /// <summary>以 https://api.example.com 為本站的假請求；讓 <see cref="RefreshRequestGuard"/> 可以直接傳入。</summary>
    private sealed class DefaultHttpRequestFixture
    {
        private readonly DefaultHttpContext _context = new();

        public DefaultHttpRequestFixture(string? origin, string? header)
        {
            _context.Request.Scheme = "https";
            _context.Request.Host = new HostString("api.example.com");
            if (origin is not null)
            {
                _context.Request.Headers.Origin = origin;
            }

            if (header is not null)
            {
                _context.Request.Headers[RefreshRequestGuard.RequiredHeader] = header;
            }
        }

        public static implicit operator HttpRequest(DefaultHttpRequestFixture fixture) => fixture._context.Request;
    }
}

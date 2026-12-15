using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;
using {{projectName.pascal}}.Api.Modules.Access;
using {{projectName.pascal}}.Api.Modules.Files;
using {{projectName.pascal}}.Api.Modules.Files.Data;

namespace {{projectName.pascal}}.Api.Tests.Modules.Files;

/// <summary>
/// 驗證受控附件：先授權再上傳、檔案服務回呼核對後才可見、下載每次重新檢查權限、未授權與資料範圍外一律拒絕、刪除與孤兒清理。
/// </summary>
public sealed class FileApiTests : IDisposable
{
    private const string Password = "correct horse battery";
    private const string TokenSecret = "test-media-token-secret-0123456789-abcdef";
    private const string CallbackSecret = "test-media-callback-secret-0123456789-abc";

    /// <summary>測試用的檔案服務設定。</summary>
    internal static readonly Dictionary<string, string?> MediaSettingsForTests = new()
    {
        ["Media:TokenSecret"] = TokenSecret,
        ["Media:CallbackSecret"] = CallbackSecret,
    };

    private readonly TestClock _clock = new();
    private readonly ApiFactory _factory;

    public FileApiTests()
    {
        _factory = new ApiFactory(MediaSettingsForTests, _clock);
        _factory.CreateSchema();
    }

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task Upload_BecomesVisibleOnlyAfterTheMediaServerConfirms()
    {
        var admin = await AdminAsync();
        var ticket = await BeginAsync(admin, "報價單.pdf", 1234);
        Assert.Equal("single", ticket.GetProperty("mode").GetString());
        var fileId = ticket.GetProperty("fileId").GetString()!;
        Assert.Equal($"/media/uploads/{fileId}", ticket.GetProperty("uploadUrl").GetString());

        var payload = VerifyToken(ticket.GetProperty("token").GetString()!);
        Assert.Equal("upload", payload.GetProperty("purpose").GetString());
        Assert.Equal(fileId, payload.GetProperty("fileId").GetString());
        Assert.Equal("pdf", payload.GetProperty("ext").GetString());
        Assert.Equal(1234, payload.GetProperty("size").GetInt64());

        Assert.Equal(0, await CountAsync(admin));
        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync(new Uri($"/api/files/{fileId}/download-url", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);

        Assert.Equal(HttpStatusCode.Unauthorized, (await CallbackAsync(fileId, 1234, "wrong-secret")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await CallbackAsync(fileId, 999)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await CallbackAsync(fileId, 1234)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await CallbackAsync(fileId, 1234)).StatusCode);

        Assert.Equal(1, await CountAsync(admin));
        var link = await admin.GetAsync(new Uri($"/api/files/{fileId}/download-url?inline=true", UriKind.Relative), TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, link.StatusCode);
        var url = (await link.ReadJsonAsync()).GetProperty("url").GetString()!;
        Assert.StartsWith($"/media/files/{fileId}?token=", url, StringComparison.Ordinal);
        var download = VerifyToken(url[(url.IndexOf("token=", StringComparison.Ordinal) + 6)..]);
        Assert.Equal("download", download.GetProperty("purpose").GetString());
        Assert.True(download.GetProperty("inline").GetBoolean());
        Assert.Equal("報價單.pdf", download.GetProperty("name").GetString());
    }

    [Theory]
    [InlineData("unknown_owner", 0, "a.pdf", 10, HttpStatusCode.Forbidden)]
    [InlineData("library", 7, "a.pdf", 10, HttpStatusCode.Forbidden)]
    [InlineData("library", 0, "setup.exe", 10, HttpStatusCode.BadRequest)]
    [InlineData("library", 0, "noextension", 10, HttpStatusCode.BadRequest)]
    [InlineData("library", 0, "big.pdf", 60L * 1024 * 1024, HttpStatusCode.BadRequest)]
    [InlineData("library", 0, "empty.pdf", 0, HttpStatusCode.BadRequest)]
    public async Task Upload_RejectsUnknownOwnersDisallowedTypesAndBadSizes(string ownerType, long ownerId, string fileName, long size, HttpStatusCode expected)
    {
        var admin = await AdminAsync();
        var response = await admin.SendJsonAsync(HttpMethod.Post, "/api/files/uploads", new { ownerType, ownerId, category = (string?)null, fileName, sizeBytes = size });
        Assert.Equal(expected, response.StatusCode);
    }

    [Fact]
    public async Task Access_RequiresPermissionsAndRespectsTheOwnScope()
    {
        var admin = await AdminAsync();
        var adminFile = await UploadReadyAsync(admin, "admin.pdf");
        var staffId = await _factory.SeedUserAsync("staff@example.com", Password, SeedRoles.Staff);
        var staff = await _factory.LoginBrowserAsync("staff@example.com", Password);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.GetAsync(new Uri("/api/files?ownerType=library&ownerId=0", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await staff.SendJsonAsync(HttpMethod.Post, "/api/files/uploads", new { ownerType = "library", ownerId = 0, fileName = "a.pdf", sizeBytes = 10 })).StatusCode);

        var role = await admin.SendJsonAsync(HttpMethod.Post, "/api/roles", new { name = "檔案使用者", description = (string?)null, permissions = new[] { FilePermissionGroup.FileRead, FilePermissionGroup.FileCreate, FilePermissionGroup.FileDelete } });
        var roleId = (await role.ReadJsonAsync()).GetProperty("id").GetInt64();
        Assert.Equal(HttpStatusCode.OK, (await admin.SendJsonAsync(HttpMethod.Put, $"/api/users/{staffId}/access", new { roleId, dataScope = "own" })).StatusCode);
        staff = await _factory.LoginBrowserAsync("staff@example.com", Password);

        var staffFile = await UploadReadyAsync(staff, "staff.pdf");
        Assert.Equal(1, await CountAsync(staff));
        Assert.Equal(2, await CountAsync(admin));
        Assert.Equal(HttpStatusCode.NotFound, (await staff.GetAsync(new Uri($"/api/files/{adminFile}/download-url", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await staff.DeleteAsync(new Uri($"/api/files/{adminFile}", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await staff.GetAsync(new Uri($"/api/files/{staffFile}/download-url", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await staff.SendJsonAsync(HttpMethod.Post, $"/api/files/{adminFile}/upload-token")).StatusCode);
    }

    [Fact]
    public async Task Delete_HidesTheFileAndTheMediaServerCanNoLongerConfirmIt()
    {
        var admin = await AdminAsync();
        var fileId = await UploadReadyAsync(admin, "a.pdf");
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync(new Uri($"/api/files/{fileId}", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);
        Assert.Equal(0, await CountAsync(admin));
        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync(new Uri($"/api/files/{fileId}/download-url", UriKind.Relative), TestContext.Current.CancellationToken)).StatusCode);

        Assert.Equal(HttpStatusCode.NotFound, (await CallbackAsync(fileId, 100)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await CallbackAsync(Guid.NewGuid().ToString(), 10)).StatusCode);
    }

    [Fact]
    public async Task RenewUploadToken_OnlyForTheUploaderWhileUploading()
    {
        var admin = await AdminAsync();
        var fileId = (await BeginAsync(admin, "a.pdf", 10)).GetProperty("fileId").GetString()!;
        var renewed = await admin.SendJsonAsync(HttpMethod.Post, $"/api/files/{fileId}/upload-token");
        Assert.Equal(HttpStatusCode.OK, renewed.StatusCode);
        Assert.Equal(fileId, VerifyToken((await renewed.ReadJsonAsync()).GetProperty("token").GetString()!).GetProperty("fileId").GetString());
        await CallbackAsync(fileId, 10);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.SendJsonAsync(HttpMethod.Post, $"/api/files/{fileId}/upload-token")).StatusCode);
    }

    [Fact]
    public async Task Cleanup_MarksStaleUploadsAndPurgesTheirObjects()
    {
        var admin = await AdminAsync();
        var stale = (await BeginAsync(admin, "stale.pdf", 10)).GetProperty("fileId").GetString()!;
        var kept = await UploadReadyAsync(admin, "kept.pdf");
        var deleted = await UploadReadyAsync(admin, "deleted.pdf");
        await admin.DeleteAsync(new Uri($"/api/files/{deleted}", UriKind.Relative), TestContext.Current.CancellationToken);
        _clock.Advance(TimeSpan.FromHours(25));

        var handler = new RecordingHandler();
        Assert.Equal(1, await RunCleanerAsync(handler));
        Assert.Contains(stale, handler.Bodies.Single(), StringComparison.Ordinal);
        Assert.Equal(CallbackSecret, handler.Secrets.Single());
        Assert.Equal(0, await RunCleanerAsync(handler));

        _clock.Advance(TimeSpan.FromDays(31));
        Assert.Equal(1, await RunCleanerAsync(handler));
        Assert.Contains(deleted, handler.Bodies[^1], StringComparison.Ordinal);
        Assert.DoesNotContain(kept, handler.Bodies[^1], StringComparison.Ordinal);
    }

    [Fact]
    public async Task WithoutMediaSettings_UploadsAreRefused()
    {
        using var factory = new ApiFactory();
        factory.CreateSchema();
        await factory.SeedUserAsync("admin@example.com", Password);
        var admin = await factory.LoginBrowserAsync("admin@example.com", Password);
        var response = await admin.SendJsonAsync(HttpMethod.Post, "/api/files/uploads", new { ownerType = "library", ownerId = 0, fileName = "a.pdf", sizeBytes = 10 });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("file.service_unavailable", await response.ReadErrorCodeAsync());
        Assert.Equal(HttpStatusCode.Unauthorized, (await factory.CreateRawClient().PostAsJsonAsync($"/api/internal/files/{Guid.NewGuid()}/completed", new { sizeBytes = 1, sha256 = new string('a', 64) }, TestContext.Current.CancellationToken)).StatusCode);
    }

    /// <summary>
    /// 驗證 token 的簽章並取出內容，確認與檔案服務的格式一致。
    /// </summary>
    /// <param name="token">token。</param>
    /// <returns>內容。</returns>
    internal static JsonElement VerifyToken(string token)
    {
        var parts = token.Split('.');
        Assert.Equal(2, parts.Length);
        var expected = Convert.ToBase64String(HMACSHA256.HashData(Encoding.UTF8.GetBytes(TokenSecret), Encoding.ASCII.GetBytes(parts[0]))).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        Assert.Equal(expected, parts[1]);
        var body = parts[0].Replace('-', '+').Replace('_', '/');
        body = body.PadRight(body.Length + ((4 - (body.Length % 4)) % 4), '=');
        using var document = JsonDocument.Parse(Convert.FromBase64String(body));
        var payload = document.RootElement.Clone();
        Assert.Equal(1, payload.GetProperty("v").GetInt32());
        return payload;
    }

    /// <summary>
    /// 模擬檔案服務的完成回呼。
    /// </summary>
    /// <param name="fileId">檔案。</param>
    /// <param name="size">實際大小。</param>
    /// <param name="secret">回呼秘密。</param>
    /// <returns>回應。</returns>
    internal Task<HttpResponseMessage> CallbackAsync(string fileId, long size, string secret = CallbackSecret)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, $"/api/internal/files/{fileId}/completed")
        {
            Content = JsonContent.Create(new { sizeBytes = size, sha256 = new string('a', 64) }),
        };
        request.Headers.Add(FileCallbackController.SecretHeader, secret);
        return _factory.CreateRawClient().SendAsync(request, TestContext.Current.CancellationToken);
    }

    private async Task<HttpClient> AdminAsync()
    {
        await _factory.SeedUserAsync("admin@example.com", Password);
        return await _factory.LoginBrowserAsync("admin@example.com", Password);
    }

    private static async Task<JsonElement> BeginAsync(HttpClient client, string fileName, long size)
    {
        var response = await client.SendJsonAsync(HttpMethod.Post, "/api/files/uploads", new { ownerType = "library", ownerId = 0, category = (string?)null, fileName, sizeBytes = size });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.ReadJsonAsync();
    }

    private async Task<string> UploadReadyAsync(HttpClient client, string fileName)
    {
        var fileId = (await BeginAsync(client, fileName, 100)).GetProperty("fileId").GetString()!;
        Assert.Equal(HttpStatusCode.NoContent, (await CallbackAsync(fileId, 100)).StatusCode);
        return fileId;
    }

    private static async Task<int> CountAsync(HttpClient client)
    {
        var response = await client.GetAsync(new Uri("/api/files?ownerType=library&ownerId=0", UriKind.Relative), TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.ReadJsonAsync()).GetProperty("total").GetInt32();
    }

    private async Task<int> RunCleanerAsync(RecordingHandler handler)
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var provider = scope.ServiceProvider;
        using var tenant = provider.GetRequiredService<ICurrentTenant>().Use(null);
        using var http = new HttpClient(handler, disposeHandler: false);
        var cleaner = new FileCleaner(provider.GetRequiredService<IFileRepository>(), http, provider.GetRequiredService<IOptions<MediaSettings>>(), _clock, NullLogger<FileCleaner>.Instance);
        return await cleaner.RunAsync(TestContext.Current.CancellationToken);
    }

    /// <summary>記錄清除請求、一律回成功的假檔案服務。</summary>
    private sealed class RecordingHandler : HttpMessageHandler
    {
        /// <summary>收到的請求內容。</summary>
        public List<string> Bodies { get; } = [];

        /// <summary>收到的回呼秘密。</summary>
        public List<string> Secrets { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Bodies.Add(await request.Content!.ReadAsStringAsync(cancellationToken));
            Secrets.Add(request.Headers.GetValues(FileCallbackController.SecretHeader).Single());
            return new HttpResponseMessage(HttpStatusCode.OK);
        }
    }
}

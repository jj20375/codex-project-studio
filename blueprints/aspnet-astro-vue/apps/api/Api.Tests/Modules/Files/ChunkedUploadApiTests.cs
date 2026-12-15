using System.Net;

namespace {{projectName.pascal}}.Api.Tests.Modules.Files;

/// <summary>
/// 驗證分段上傳的 API 端：簽發分段用途的 token（含每段大小與宣告總大小）、大小上限與單次上傳不同、換發 token 沿用分段方式，
/// 完成確認與單次上傳共用同一個回呼。分段本身的收送與續傳由檔案服務的測試涵蓋。
/// </summary>
public sealed class ChunkedUploadApiTests : IDisposable
{
    private const string Password = "correct horse battery";

    private readonly ApiFactory _factory = new(FileApiTests.MediaSettingsForTests);

    public ChunkedUploadApiTests() => _factory.CreateSchema();

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task ChunkedUpload_IssuesAChunkedTokenAndRenewsItForResume()
    {
        var admin = await AdminAsync();
        var size = 200L * 1024 * 1024;
        var response = await admin.SendJsonAsync(HttpMethod.Post, "/api/files/chunked-uploads", new { ownerType = "library", ownerId = 0, fileName = "影片.mp4", sizeBytes = size });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var ticket = await response.ReadJsonAsync();
        var fileId = ticket.GetProperty("fileId").GetString()!;
        Assert.Equal("chunked", ticket.GetProperty("mode").GetString());
        Assert.Equal($"/media/chunked/{fileId}", ticket.GetProperty("uploadUrl").GetString());
        Assert.Equal(8L * 1024 * 1024, ticket.GetProperty("chunkSize").GetInt64());

        var payload = FileApiTests.VerifyToken(ticket.GetProperty("token").GetString()!);
        Assert.Equal("chunked", payload.GetProperty("purpose").GetString());
        Assert.Equal(size, payload.GetProperty("size").GetInt64());
        Assert.Equal(8L * 1024 * 1024, payload.GetProperty("chunkSize").GetInt64());

        var renewed = await admin.SendJsonAsync(HttpMethod.Post, $"/api/files/{fileId}/upload-token");
        Assert.Equal(HttpStatusCode.OK, renewed.StatusCode);
        Assert.Equal("chunked", FileApiTests.VerifyToken((await renewed.ReadJsonAsync()).GetProperty("token").GetString()!).GetProperty("purpose").GetString());
    }

    [Fact]
    public async Task ChunkedUpload_HasItsOwnSizeLimitAndTheSameOwnerRules()
    {
        var admin = await AdminAsync();
        var tooBigForSingle = 60L * 1024 * 1024;
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.SendJsonAsync(HttpMethod.Post, "/api/files/uploads", new { ownerType = "library", ownerId = 0, fileName = "a.mp4", sizeBytes = tooBigForSingle })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.SendJsonAsync(HttpMethod.Post, "/api/files/chunked-uploads", new { ownerType = "library", ownerId = 0, fileName = "a.mp4", sizeBytes = tooBigForSingle })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.SendJsonAsync(HttpMethod.Post, "/api/files/chunked-uploads", new { ownerType = "library", ownerId = 0, fileName = "a.mp4", sizeBytes = 5L * 1024 * 1024 * 1024 })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.SendJsonAsync(HttpMethod.Post, "/api/files/chunked-uploads", new { ownerType = "unknown_owner", ownerId = 0, fileName = "a.mp4", sizeBytes = 10 })).StatusCode);

        var anonymous = _factory.CreateRawClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.SendJsonAsync(HttpMethod.Post, "/api/files/chunked-uploads", new { ownerType = "library", ownerId = 0, fileName = "a.mp4", sizeBytes = 10 })).StatusCode);
    }

    private async Task<HttpClient> AdminAsync()
    {
        await _factory.SeedUserAsync("admin@example.com", Password);
        return await _factory.LoginBrowserAsync("admin@example.com", Password);
    }
}

using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;
using {{projectName.pascal}}.Api.Modules.Files.Data;

namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>
/// 簽發檔案服務的 token：「base64url(JSON).base64url(HMAC-SHA256)」，內容限定用途、檔案、物件 key、大小與到期時間。
/// 格式與檔案服務 apps/media-server/src/tokens.ts 是同一份契約，欄位名稱不可改。
/// </summary>
/// <param name="settings">檔案服務設定。</param>
/// <param name="clock">時間來源。</param>
public sealed class FileTokenService(IOptions<MediaSettings> settings, TimeProvider clock)
{
    /// <summary>token 內容序列化成 camelCase，與檔案服務一致。</summary>
    private static readonly JsonSerializerOptions _json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    /// <summary>
    /// 簽發上傳 token。
    /// </summary>
    /// <param name="file">檔案。</param>
    /// <returns>token 與到期時間。</returns>
    public IssuedToken ForUpload(FileEntity file)
    {
        ArgumentNullException.ThrowIfNull(file);
        var chunked = file.UploadMode == FileUploadMode.Chunked;
        return Sign(file, chunked ? "chunked" : "upload", chunked ? ChunkBytes : 0, inline: false, TimeSpan.FromMinutes(settings.Value.UploadTokenMinutes));
    }

    /// <summary>
    /// 簽發下載 token。
    /// </summary>
    /// <param name="file">檔案。</param>
    /// <param name="inline">是否在瀏覽器內直接顯示（檔案服務只對圖片與 PDF 生效）。</param>
    /// <returns>token 與到期時間。</returns>
    public IssuedToken ForDownload(FileEntity file, bool inline)
    {
        ArgumentNullException.ThrowIfNull(file);
        return Sign(file, "download", 0, inline, TimeSpan.FromMinutes(settings.Value.DownloadTokenMinutes));
    }

    /// <summary>分段上傳每段的位元組數。</summary>
    public long ChunkBytes => settings.Value.ChunkMegabytes * 1024L * 1024L;

    /// <summary>組出內容並簽章。</summary>
    private IssuedToken Sign(FileEntity file, string purpose, long chunkSize, bool inline, TimeSpan lifetime)
    {
        var secret = settings.Value.TokenSecret ?? throw new InvalidOperationException("檔案服務的 token 金鑰未設定");
        var expiresAt = clock.GetUtcNow().Add(lifetime);
        var payload = new FileTokenPayload(1, purpose, file.PublicId.ToString(), file.StorageKey, file.Extension, file.ContentType, file.OriginalName,
            purpose == "download" ? 0 : file.SizeBytes, chunkSize, inline, expiresAt.ToUnixTimeSeconds());
        var body = Base64Url(JsonSerializer.SerializeToUtf8Bytes(payload, _json));
        var signature = Base64Url(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.ASCII.GetBytes(body)));
        return new IssuedToken($"{body}.{signature}", expiresAt.UtcDateTime);
    }

    /// <summary>base64url（不補等號）。</summary>
    private static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    /// <summary>token 內容；欄位順序不影響驗證，名稱必須與檔案服務一致。</summary>
    private sealed record FileTokenPayload(
        [property: JsonPropertyName("v")] int V,
        string Purpose,
        string FileId,
        string Key,
        string Ext,
        string ContentType,
        string Name,
        long Size,
        long ChunkSize,
        bool Inline,
        long Exp);
}

/// <summary>
/// 簽發的 token。
/// </summary>
/// <param name="Token">token 字串。</param>
/// <param name="ExpiresAt">到期時間（UTC）。</param>
public sealed record IssuedToken(string Token, DateTime ExpiresAt);

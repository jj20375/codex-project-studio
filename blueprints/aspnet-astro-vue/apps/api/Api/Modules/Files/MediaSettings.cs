namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>
/// 檔案服務的設定（設定區段 Media，環境變數為 Media__TokenSecret 等）。秘密沒有設定時上傳與下載回 503，其餘功能照常運作；
/// TokenSecret 與 CallbackSecret 必須和檔案服務（apps/media-server）的 MEDIA_TOKEN_SECRET、MEDIA_CALLBACK_SECRET 相同。
/// </summary>
public sealed class MediaSettings
{
    /// <summary>設定區段名稱。</summary>
    public const string Section = "Media";

    /// <summary>簽發上傳與下載 token 的金鑰，至少 32 字元。</summary>
    public string? TokenSecret { get; set; }

    /// <summary>檔案服務回呼 API、API 呼叫檔案服務內部端點時互相驗證的秘密，至少 32 字元。</summary>
    public string? CallbackSecret { get; set; }

    /// <summary>檔案服務的內部位址（清除物件用），例如 http://media-server:5100；本機開發為 http://127.0.0.1:5100。</summary>
    public string InternalUrl { get; set; } = "http://127.0.0.1:5100";

    /// <summary>瀏覽器使用的檔案服務路徑前綴（同源，不含對外路徑前綴，由前端加上）。</summary>
    public string PublicPath { get; set; } = "/media";

    /// <summary>單次上傳的大小上限（MB）。</summary>
    public int MaxUploadMegabytes { get; set; } = 50;

    /// <summary>分段上傳的大小上限（MB）；沒有勾選分段上傳時不使用。</summary>
    public int MaxChunkedUploadMegabytes { get; set; } = 4096;

    /// <summary>分段上傳每段的大小（MB）。</summary>
    public int ChunkMegabytes { get; set; } = 8;

    /// <summary>上傳 token 的有效分鐘數；大型檔案上傳中途過期時，前端向 API 換發後續傳。</summary>
    public int UploadTokenMinutes { get; set; } = 30;

    /// <summary>下載 token 的有效分鐘數；每次下載都重新檢查授權後簽發。</summary>
    public int DownloadTokenMinutes { get; set; } = 5;

    /// <summary>上傳逾時幾小時仍未完成就標記刪除並清除。</summary>
    public int StaleUploadHours { get; set; } = 24;

    /// <summary>刪除的檔案保留幾天後才從檔案服務清除（期間可由資料庫還原）。</summary>
    public int PurgeAfterDays { get; set; } = 30;

    /// <summary>清理工作的間隔（分鐘）。</summary>
    public int CleanupMinutes { get; set; } = 60;

    /// <summary>秘密是否已設定；沒有設定時不簽發任何 token。</summary>
    public bool IsConfigured =>
        TokenSecret is { Length: >= 32 } && CallbackSecret is { Length: >= 32 }
        && !TokenSecret.StartsWith("change-me", StringComparison.Ordinal) && !CallbackSecret.StartsWith("change-me", StringComparison.Ordinal);
}

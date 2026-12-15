namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>
/// 允許上傳的檔案類型（副檔名對應 Content-Type）。必須與檔案服務 apps/media-server/src/file-types.ts 的清單完全一致，
/// 檔案服務會再依檔頭確認內容；FileTypesConsistencyTests 會比對兩邊。新增類型時兩邊一起改。
/// </summary>
public static class FileTypes
{
    /// <summary>允許的類型，鍵為小寫副檔名。</summary>
    public static IReadOnlyDictionary<string, string> All { get; } = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["pdf"] = "application/pdf",
        ["png"] = "image/png",
        ["jpg"] = "image/jpeg",
        ["jpeg"] = "image/jpeg",
        ["gif"] = "image/gif",
        ["webp"] = "image/webp",
        ["mp4"] = "video/mp4",
        ["zip"] = "application/zip",
        ["docx"] = "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ["xlsx"] = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ["pptx"] = "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ["txt"] = "text/plain; charset=utf-8",
        ["csv"] = "text/csv; charset=utf-8",
    };

    /// <summary>
    /// 從檔名取出副檔名。
    /// </summary>
    /// <param name="fileName">原始檔名。</param>
    /// <returns>小寫、不含點的副檔名；沒有副檔名時為空字串。</returns>
    public static string ExtensionOf(string fileName)
    {
        ArgumentNullException.ThrowIfNull(fileName);
        var dot = fileName.LastIndexOf('.');
        return dot < 0 || dot == fileName.Length - 1 ? string.Empty : fileName[(dot + 1)..].ToLowerInvariant();
    }
}

using System.ComponentModel.DataAnnotations;

namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>
/// 開始上傳的請求：先由 API 檢查權限、檔名與大小並建立紀錄，再拿 token 直接把檔案送到檔案服務。
/// </summary>
/// <param name="OwnerType">業務資料類型代號（例如 library、quote）。</param>
/// <param name="OwnerId">業務資料識別碼；檔案庫為 0。</param>
/// <param name="Category">分類代號；沒有分類為 null。</param>
/// <param name="FileName">原始檔名（含副檔名）。</param>
/// <param name="SizeBytes">檔案大小（位元組），檔案服務完成時會核對實際大小。</param>
public sealed record BeginUploadRequest(
    [Required(ErrorMessage = "請指定附件所屬的資料類型"), RegularExpression("^[a-z][a-z0-9_]{0,49}$", ErrorMessage = "資料類型代號須為英文小寫、數字與底線")] string OwnerType,
    [Range(0, long.MaxValue, ErrorMessage = "資料識別碼不正確")] long OwnerId,
    [RegularExpression("^[a-z][a-z0-9_]{0,49}$", ErrorMessage = "分類代號須為英文小寫、數字與底線")] string? Category,
    [Required(ErrorMessage = "請提供檔名"), StringLength(255, MinimumLength = 1, ErrorMessage = "檔名須為 1 到 255 字")] string FileName,
    [Range(1, long.MaxValue, ErrorMessage = "不能上傳空白檔案")] long SizeBytes);

/// <summary>
/// 上傳授權：瀏覽器帶著 token 把檔案送到 UploadUrl。
/// </summary>
/// <param name="FileId">檔案對外識別碼。</param>
/// <param name="Mode">上傳方式：single 或 chunked。</param>
/// <param name="UploadUrl">檔案服務的上傳網址（站內路徑，前端加上對外前綴）。</param>
/// <param name="Token">上傳 token，放在 Authorization: Bearer。</param>
/// <param name="ExpiresAt">token 到期時間（UTC）；過期前未完成時向 API 換發。</param>
/// <param name="ChunkSize">分段大小（位元組）；單次上傳為 0。</param>
public sealed record UploadTicketResponse(Guid FileId, string Mode, string UploadUrl, string Token, DateTime ExpiresAt, long ChunkSize);

/// <summary>
/// 列表中的一個附件。
/// </summary>
/// <param name="FileId">檔案對外識別碼。</param>
/// <param name="FileName">原始檔名。</param>
/// <param name="ContentType">Content-Type。</param>
/// <param name="SizeBytes">大小（位元組）。</param>
/// <param name="Category">分類代號。</param>
/// <param name="CreatedBy">上傳者帳號。</param>
/// <param name="CreatedAt">上傳時間（UTC）。</param>
public sealed record FileResponse(Guid FileId, string FileName, string ContentType, long SizeBytes, string? Category, long? CreatedBy, DateTime CreatedAt);

/// <summary>
/// 列出附件的條件。
/// </summary>
/// <param name="OwnerType">業務資料類型代號。</param>
/// <param name="OwnerId">業務資料識別碼。</param>
public sealed record FileOwnerQuery(
    [Required(ErrorMessage = "請指定附件所屬的資料類型"), RegularExpression("^[a-z][a-z0-9_]{0,49}$", ErrorMessage = "資料類型代號須為英文小寫、數字與底線")] string OwnerType,
    [Range(0, long.MaxValue, ErrorMessage = "資料識別碼不正確")] long OwnerId);

/// <summary>
/// 下載連結。
/// </summary>
/// <param name="Url">檔案服務的下載網址（站內路徑，含 token，前端加上對外前綴）。</param>
/// <param name="ExpiresAt">到期時間（UTC）。</param>
public sealed record DownloadUrlResponse(string Url, DateTime ExpiresAt);

/// <summary>
/// 檔案服務的完成回呼內容。
/// </summary>
/// <param name="SizeBytes">實際大小（位元組）。</param>
/// <param name="Sha256">內容的 SHA-256（十六進位小寫）。</param>
public sealed record FileCompletedRequest(
    [Range(1, long.MaxValue)] long SizeBytes,
    [Required, RegularExpression("^[0-9a-f]{64}$")] string Sha256);

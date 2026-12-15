using System.ComponentModel.DataAnnotations;

namespace {{projectName.pascal}}.Api.Modules.PublicSite;

/// <summary>
/// 後台看到的一則消息。
/// </summary>
/// <param name="Id">識別碼。</param>
/// <param name="PublicId">公開網址使用的識別碼。</param>
/// <param name="Title">標題。</param>
/// <param name="Summary">摘要。</param>
/// <param name="Body">內文（純文字）。</param>
/// <param name="IsPublished">是否發布。</param>
/// <param name="PublishedAt">發布時間（UTC）。</param>
/// <param name="UpdatedAt">最後更新時間（UTC）。</param>
public sealed record NewsPostResponse(long Id, Guid PublicId, string Title, string? Summary, string Body, bool IsPublished, DateTime? PublishedAt, DateTime UpdatedAt);

/// <summary>
/// 新增或修改消息的請求。
/// </summary>
/// <param name="Title">標題。</param>
/// <param name="Summary">摘要。</param>
/// <param name="Body">內文（純文字）。</param>
/// <param name="IsPublished">是否發布。</param>
/// <param name="PublishedAt">發布時間（UTC）；發布但未填時以現在為準，填未來時間代表排程發布。</param>
public sealed record SaveNewsPostRequest(
    [Required(ErrorMessage = "請填寫標題"), StringLength(200, MinimumLength = 1, ErrorMessage = "標題須為 1 到 200 字")] string Title,
    [StringLength(500, ErrorMessage = "摘要最多 500 字")] string? Summary,
    [Required(ErrorMessage = "請填寫內文"), StringLength(20000, MinimumLength = 1, ErrorMessage = "內文須為 1 到 20000 字")] string Body,
    bool IsPublished,
    DateTime? PublishedAt);

/// <summary>
/// 公開端點的查詢條件。
/// </summary>
public sealed class PublicNewsQuery
{
    /// <summary>頁碼，從 1 開始。</summary>
    [Range(1, 10_000, ErrorMessage = "頁碼須從 1 開始")]
    public int Page { get; init; } = 1;

    /// <summary>每頁筆數。</summary>
    [Range(1, 50, ErrorMessage = "每頁筆數須為 1 到 50")]
    public int PageSize { get; init; } = 10;
}

/// <summary>
/// 公開網站看到的一則消息；只含對外可公開的欄位。
/// </summary>
/// <param name="Id">公開識別碼。</param>
/// <param name="Title">標題。</param>
/// <param name="Summary">摘要。</param>
/// <param name="Body">內文；列表中為 null。</param>
/// <param name="PublishedAt">發布時間（UTC）。</param>
public sealed record PublicNewsResponse(Guid Id, string Title, string? Summary, string? Body, DateTime PublishedAt);

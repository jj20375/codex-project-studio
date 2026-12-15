using System.ComponentModel.DataAnnotations;

namespace {{projectName.pascal}}.Api.Infrastructure.Http;

/// <summary>
/// 列表查詢的統一條件（網址查詢字串：keyword、page、pageSize、sort、desc）。搜尋、排序與分頁都在資料庫查詢處理，前端只送條件；
/// 超出範圍的值由 [ApiController] 的模型驗證回 400（errorCode 為 request.invalid）。
/// </summary>
public sealed class ListQuery
{
    /// <summary>未指定時每頁筆數。</summary>
    public const int DefaultPageSize = 20;

    /// <summary>每頁筆數上限，避免一次讀出大量資料。</summary>
    public const int MaxPageSize = 200;

    /// <summary>關鍵字；比對哪些欄位由各列表決定，空白視為不搜尋。</summary>
    [StringLength(100, ErrorMessage = "關鍵字最多 100 字")]
    public string? Keyword { get; init; }

    /// <summary>第幾頁，從 1 開始。</summary>
    [Range(1, 1_000_000, ErrorMessage = "頁碼須從 1 開始")]
    public int Page { get; init; } = 1;

    /// <summary>每頁筆數，預設 20、上限 200。</summary>
    [Range(1, MaxPageSize, ErrorMessage = "每頁筆數須為 1 到 200")]
    public int PageSize { get; init; } = DefaultPageSize;

    /// <summary>排序欄位代號（snake_case，例如 created_at）；各列表公開可排序的代號，不支援的代號依列表的預設排序。</summary>
    [StringLength(50, ErrorMessage = "排序欄位代號最多 50 字")]
    public string? Sort { get; init; }

    /// <summary>是否由大到小排序；沒有指定 sort 時由列表的預設排序決定方向。</summary>
    public bool Desc { get; init; }

    /// <summary>
    /// 去除前後空白並轉成小寫的關鍵字；空白時為 null。搜尋一律不分大小寫：Repository 把欄位也轉小寫再比對
    /// （<c>column.ToLower().Contains(term)</c>），PostgreSQL 預設區分大小寫的比較才會與 MariaDB、SQL Server 結果一致。
    /// </summary>
    public string? Term => string.IsNullOrWhiteSpace(Keyword) ? null : Keyword.Trim().ToLowerInvariant();
}

/// <summary>
/// 列表查詢的回傳格式，JSON 為 { total, page, pageSize, items }。
/// </summary>
/// <typeparam name="T">每一列的契約。</typeparam>
/// <param name="Total">符合條件的總筆數（不受分頁影響），前端用來算頁數。</param>
/// <param name="Page">目前頁碼。</param>
/// <param name="PageSize">每頁筆數。</param>
/// <param name="Items">這一頁的資料。</param>
public sealed record PagedResult<T>(int Total, int Page, int PageSize, IReadOnlyList<T> Items)
{
    /// <summary>
    /// 轉換每一列的型別（例如 Entity 轉成契約），保留分頁資訊。
    /// </summary>
    /// <typeparam name="TResult">轉換後的型別。</typeparam>
    /// <param name="selector">轉換方式。</param>
    /// <returns>同一頁、轉換後的結果。</returns>
    public PagedResult<TResult> Map<TResult>(Func<T, TResult> selector) => new(Total, Page, PageSize, [.. Items.Select(selector)]);
}

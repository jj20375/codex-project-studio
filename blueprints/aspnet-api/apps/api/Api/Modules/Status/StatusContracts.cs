namespace {{projectName.pascal}}.Api.Modules.Status;

/// <summary>
/// 服務狀態的回應契約，供前端與部署健康檢查使用。
/// </summary>
/// <param name="Service">服務名稱。</param>
/// <param name="Database">資料庫連線狀態。</param>
/// <param name="CheckedAt">檢查時間（UTC）。</param>
public sealed record StatusResponse(string Service, DatabaseState Database, DateTimeOffset CheckedAt);

/// <summary>
/// 資料庫連線狀態。
/// </summary>
public enum DatabaseState
{
    /// <summary>可以連線。</summary>
    Ok,

    /// <summary>無法連線；API 仍可回應，方便判斷是資料庫而不是 API 出問題。</summary>
    Unavailable,
}

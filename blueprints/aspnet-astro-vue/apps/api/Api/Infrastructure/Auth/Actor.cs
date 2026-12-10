namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 執行操作的登入者；授予檢查與稽核紀錄都需要，由 Controller 從已驗證的 access token 取得後傳給 Service。
/// </summary>
/// <param name="UserId">登入者帳號。</param>
/// <param name="Name">操作當下的顯示名稱，寫進稽核紀錄。</param>
public sealed record Actor(long UserId, string Name);

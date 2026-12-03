namespace {{projectName.pascal}}.Api.Tests;

/// <summary>
/// 可以快轉的時間來源。從真實的現在開始（瀏覽器的 Cookie 到期判斷用真實時間，起點不能落在過去），只往未來走，
/// 用來測 access token 到期、refresh token 到期與重複使用的寬限時間。
/// </summary>
internal sealed class TestClock : TimeProvider
{
    private DateTimeOffset _now = DateTimeOffset.UtcNow;

    /// <summary>
    /// 把時間往未來快轉。
    /// </summary>
    /// <param name="duration">要快轉的長度。</param>
    public void Advance(TimeSpan duration) => _now += duration;

    /// <summary>
    /// 直接設定目前時間，用來測依時區與切點換算的營業日；只在需要精確時間點的測試使用。
    /// </summary>
    /// <param name="now">新的目前時間。</param>
    public void Set(DateTimeOffset now) => _now = now;

    public override DateTimeOffset GetUtcNow() => _now;
}

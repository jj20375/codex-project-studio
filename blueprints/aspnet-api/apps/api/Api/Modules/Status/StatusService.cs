using {{projectName.pascal}}.Api.Modules.Status.Data;

namespace {{projectName.pascal}}.Api.Modules.Status;

/// <summary>
/// 組合服務狀態；業務規則放在 Service，Controller 只負責 HTTP。
/// </summary>
/// <param name="repository">狀態資料來源。</param>
/// <param name="timeProvider">時間來源，測試時可替換。</param>
public sealed class StatusService(IStatusRepository repository, TimeProvider timeProvider)
{
    /// <summary>服務名稱，回應給前端顯示。</summary>
    public const string ServiceName = "{{projectName}}";

    /// <summary>
    /// 取得目前的服務與資料庫狀態。
    /// </summary>
    /// <param name="cancellationToken">要求取消時停止檢查。</param>
    /// <returns>服務狀態。</returns>
    public async Task<StatusResponse> GetAsync(CancellationToken cancellationToken)
    {
        var connected = await repository.CanConnectAsync(cancellationToken);
        return new StatusResponse(ServiceName, connected ? DatabaseState.Ok : DatabaseState.Unavailable, timeProvider.GetUtcNow());
    }
}

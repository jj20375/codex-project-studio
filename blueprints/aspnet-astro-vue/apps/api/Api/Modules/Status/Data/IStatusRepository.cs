namespace {{projectName.pascal}}.Api.Modules.Status.Data;

/// <summary>
/// 狀態模組的資料來源；以介面隔離，讓 Service 可以用假資料測試。
/// </summary>
public interface IStatusRepository
{
    /// <summary>
    /// 確認資料庫是否可以連線。
    /// </summary>
    /// <param name="cancellationToken">要求取消時停止等待。</param>
    /// <returns>可以連線時為 true。</returns>
    Task<bool> CanConnectAsync(CancellationToken cancellationToken);
}

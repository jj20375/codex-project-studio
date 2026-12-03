namespace {{projectName.pascal}}.Api.Infrastructure.Transactions;

/// <summary>
/// 把幾個資料庫寫入包成同一個交易：全部成功才提交，任何一步丟出例外就全部還原。
/// 業務變更與它的稽核紀錄必須放在同一個交易裡，才不會出現「改了但沒有紀錄」或「有紀錄但沒改」。
/// 放在不依賴 EF Core 的命名空間，讓 Service 可以使用而不違反分層規範。
/// </summary>
public interface IUnitOfWork
{
    /// <summary>
    /// 在一個交易內執行工作；已經在交易內時直接執行，由最外層決定提交或還原。
    /// 工作回傳「失敗」結果（例如名稱重複）時仍會提交，所以失敗分支不可以先寫入資料。
    /// </summary>
    /// <typeparam name="T">工作的回傳型別。</typeparam>
    /// <param name="work">要執行的工作；丟出例外時還原交易。</param>
    /// <param name="cancellationToken">要求取消時停止並還原。</param>
    /// <returns>工作的回傳值。</returns>
    Task<T> ExecuteAsync<T>(Func<Task<T>> work, CancellationToken cancellationToken);
}

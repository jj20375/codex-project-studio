using {{projectName.pascal}}.Api.Infrastructure.Transactions;

namespace {{projectName.pascal}}.Api.Tests;

/// <summary>直接執行工作、不開交易的假交易單元；單元測試用假的資料來源，沒有真的交易可開。交易行為由資料庫層測試驗證。</summary>
internal sealed class ImmediateUnitOfWork : IUnitOfWork
{
    public Task<T> ExecuteAsync<T>(Func<Task<T>> work, CancellationToken cancellationToken) => work();
}

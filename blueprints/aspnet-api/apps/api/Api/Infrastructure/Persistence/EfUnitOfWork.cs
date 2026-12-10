using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Transactions;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 以 EF Core 的資料庫交易實作 <see cref="IUnitOfWork"/>。同一個請求的各個 Repository 共用同一個 DbContext，
/// 所以它們在交易內的寫入會一起提交或一起還原。
/// </summary>
/// <param name="db">資料庫內容。</param>
public sealed class EfUnitOfWork(AppDbContext db) : IUnitOfWork
{
    /// <inheritdoc />
    public async Task<T> ExecuteAsync<T>(Func<Task<T>> work, CancellationToken cancellationToken)
    {
        if (db.Database.CurrentTransaction is not null)
        {
            return await work();
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var result = await work();
        await transaction.CommitAsync(cancellationToken);
        return result;
    }
}

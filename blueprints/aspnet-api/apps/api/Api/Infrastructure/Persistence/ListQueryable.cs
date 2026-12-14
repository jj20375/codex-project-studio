using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using {{projectName.pascal}}.Api.Infrastructure.Http;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 列表可排序的欄位：以欄位代號對應查詢的排序鍵，只接受登記過的代號，前端無法要求任意欄位排序。
/// </summary>
/// <typeparam name="T">查詢的資料型別。</typeparam>
/// <param name="defaultSort">未指定或不支援的代號時使用的欄位代號，必須登記過。</param>
/// <param name="defaultDesc">預設排序是否由大到小。</param>
public sealed class SortColumns<T>(string defaultSort, bool defaultDesc)
{
    private readonly Dictionary<string, Func<IQueryable<T>, bool, IOrderedQueryable<T>>> _columns = new(StringComparer.Ordinal);

    /// <summary>
    /// 登記一個可排序的欄位。
    /// </summary>
    /// <typeparam name="TKey">排序鍵的型別。</typeparam>
    /// <param name="code">欄位代號（snake_case）。</param>
    /// <param name="key">排序鍵。</param>
    /// <returns>同一個物件，方便串接。</returns>
    public SortColumns<T> Add<TKey>(string code, Expression<Func<T, TKey>> key)
    {
        _columns[code] = (source, desc) => desc ? source.OrderByDescending(key) : source.OrderBy(key);
        return this;
    }

    /// <summary>
    /// 依查詢條件排序。
    /// </summary>
    /// <param name="source">要排序的查詢。</param>
    /// <param name="query">列表條件。</param>
    /// <returns>排序後的查詢；呼叫端應再以唯一鍵 ThenBy，分頁才穩定。</returns>
    public IOrderedQueryable<T> Apply(IQueryable<T> source, ListQuery query)
    {
        ArgumentNullException.ThrowIfNull(query);
        return query.Sort is { } sort && _columns.TryGetValue(sort, out var order)
            ? order(source, query.Desc)
            : _columns[defaultSort](source, defaultDesc);
    }
}

/// <summary>
/// 把排序好的查詢切成一頁。
/// </summary>
public static class ListQueryExtensions
{
    /// <summary>
    /// 計算總筆數並讀出指定頁的資料。
    /// </summary>
    /// <typeparam name="T">資料型別。</typeparam>
    /// <param name="source">已套用搜尋條件與排序的查詢。</param>
    /// <param name="query">列表條件。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>這一頁的資料與總筆數。</returns>
    public static async Task<PagedResult<T>> ToPageAsync<T>(this IOrderedQueryable<T> source, ListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var total = await source.CountAsync(cancellationToken);
        var items = await source.Skip((query.Page - 1) * query.PageSize).Take(query.PageSize).ToListAsync(cancellationToken);
        return new PagedResult<T>(total, query.Page, query.PageSize, items);
    }
}

namespace {{projectName.pascal}}.Api.Infrastructure;

/// <summary>
/// 找出專案組件內實作某個介面的類別並建立實例；模組、資料模型擴充與權限清單都靠它自動加入，
/// 依完整型別名稱排序，讓每次啟動的順序固定。
/// </summary>
public static class AppTypes
{
    /// <summary>
    /// 建立所有實作 <typeparamref name="T"/> 且有無參數建構式的類別。
    /// </summary>
    /// <typeparam name="T">要尋找的介面。</typeparam>
    /// <returns>依型別名稱排序的實例。</returns>
    public static IReadOnlyList<T> Discover<T>()
        where T : class =>
        [.. typeof(AppTypes).Assembly.GetTypes()
            .Where(type => type is { IsClass: true, IsAbstract: false } && typeof(T).IsAssignableFrom(type) && type.GetConstructor(Type.EmptyTypes) is not null)
            .OrderBy(type => type.FullName, StringComparer.Ordinal)
            .Select(type => (T)Activator.CreateInstance(type)!)];
}

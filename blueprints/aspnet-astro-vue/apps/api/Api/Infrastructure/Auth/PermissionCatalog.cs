namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 一個權限：代號與畫面顯示的資源、操作名稱。
/// </summary>
/// <param name="Code">權限代號，格式為「資源.操作」。</param>
/// <param name="ResourceName">資源的顯示名稱（權限矩陣的列）。</param>
/// <param name="ActionName">操作的顯示名稱（權限矩陣的欄）。</param>
/// <param name="IsPlatform">平台層權限（例如管理租戶）：只給平台帳號，不能放進租戶的角色。</param>
public sealed record PermissionDefinition(string Code, string ResourceName, string ActionName, bool IsPlatform = false)
{
    /// <summary>資源代號（代號中「.」之前的部分）。</summary>
    public string Resource => Code[..Code.IndexOf('.', StringComparison.Ordinal)];
}

/// <summary>
/// 一組權限；各模組各自宣告，啟動時自動收集，畫面與授權政策都以收集結果為準，不可在畫面自行發明權限代號。
/// </summary>
public interface IPermissionGroup
{
    /// <summary>這組的權限。</summary>
    IEnumerable<PermissionDefinition> Definitions { get; }
}

/// <summary>
/// 全系統的權限目錄。
/// </summary>
public static class PermissionCatalog
{
    private static readonly Lazy<IReadOnlyList<PermissionDefinition>> _all = new(Load);

    /// <summary>全部權限，依宣告順序。</summary>
    public static IReadOnlyList<PermissionDefinition> All => _all.Value;

    /// <summary>可以放進租戶角色的權限（不含平台層權限）。</summary>
    public static IEnumerable<PermissionDefinition> TenantPermissions => All.Where(permission => !permission.IsPlatform);

    /// <summary>
    /// 查詢權限。
    /// </summary>
    /// <param name="code">權限代號。</param>
    /// <returns>權限；不存在時為 null。</returns>
    public static PermissionDefinition? Find(string code) => All.FirstOrDefault(permission => permission.Code == code);

    /// <summary>
    /// 收集所有權限，代號重複時啟動即失敗，避免兩個模組用同一個代號表示不同意思。
    /// </summary>
    /// <returns>權限清單。</returns>
    private static List<PermissionDefinition> Load()
    {
        var all = AppTypes.Discover<IPermissionGroup>().SelectMany(group => group.Definitions).ToList();
        var duplicate = all.GroupBy(permission => permission.Code, StringComparer.Ordinal).FirstOrDefault(group => group.Count() > 1);
        return duplicate is null ? all : throw new InvalidOperationException($"權限代號重複：{duplicate.Key}");
    }
}

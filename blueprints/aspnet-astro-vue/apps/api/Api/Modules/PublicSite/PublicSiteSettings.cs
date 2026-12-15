namespace {{projectName.pascal}}.Api.Modules.PublicSite;

/// <summary>
/// 公開網站的設定（appsettings 的 PublicSite 區段，或環境變數 PublicSite__TenantId）。
/// </summary>
public sealed class PublicSiteSettings
{
    /// <summary>設定區段名稱。</summary>
    public const string Section = "PublicSite";

    /// <summary>
    /// 啟用多組織時，公開網站顯示哪一個租戶的內容；公開網站沒有登入者，無法從登入判斷租戶。
    /// 沒有啟用多組織時不需要設定；啟用多組織卻沒有設定時，公開端點不回傳任何內容。
    /// </summary>
    public long? TenantId { get; set; }
}

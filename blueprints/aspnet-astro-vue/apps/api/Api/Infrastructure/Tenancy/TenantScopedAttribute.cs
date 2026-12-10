namespace {{projectName.pascal}}.Api.Infrastructure.Tenancy;

/// <summary>
/// 標記資料表屬於租戶。沒有啟用多組織能力時不產生任何效果；啟用後由多組織模組加上 tenant_id、查詢過濾與歸屬保護，
/// 業務程式不需要自己處理租戶欄位。
/// </summary>
/// <param name="scope">必須屬於租戶，或平台層資料可不屬於任何租戶。</param>
[AttributeUsage(AttributeTargets.Class, Inherited = false)]
public sealed class TenantScopedAttribute(TenantScope scope) : Attribute
{
    /// <summary>租戶歸屬方式。</summary>
    public TenantScope Scope { get; } = scope;
}

/// <summary>資料表的租戶歸屬方式。</summary>
public enum TenantScope
{
    /// <summary>一定屬於某個租戶：tenant_id 不可為空，唯一鍵改成租戶內唯一，平台帳號看不到。</summary>
    Required,

    /// <summary>可以是平台層資料：tenant_id 可為空（例如平台管理員的帳號）。</summary>
    Optional,
}

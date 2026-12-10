namespace {{projectName.pascal}}.Api.Infrastructure.Tenancy;

/// <summary>
/// 目前操作所屬的租戶（公司或組織）。租戶身分只來自已驗證的登入（access token 的 tenant_id），不採信 URL、query 或 body。
/// 沒有啟用多組織能力時永遠是 null，查詢不會被過濾。
/// </summary>
public interface ICurrentTenant
{
    /// <summary>目前的租戶；平台帳號、未登入或沒有啟用多組織時為 null。</summary>
    long? TenantId { get; }

    /// <summary>
    /// 暫時切換到指定租戶，例如平台管理員建立新租戶時寫入該租戶的預設角色；離開 using 範圍後還原。
    /// </summary>
    /// <param name="tenantId">要切換的租戶；null 代表平台層。</param>
    /// <returns>釋放時還原原本租戶的物件。</returns>
    IDisposable Use(long? tenantId);
}

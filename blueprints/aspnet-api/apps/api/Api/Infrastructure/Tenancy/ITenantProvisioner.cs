namespace {{projectName.pascal}}.Api.Infrastructure.Tenancy;

/// <summary>
/// 建立租戶；只有勾選多組織能力時才會註冊。基礎程式以「是否註冊」判斷多組織是否啟用，
/// 例如建立管理員指令在多組織時改建平台管理員、測試在多組織時於測試租戶內準備帳號。
/// </summary>
public interface ITenantProvisioner
{
    /// <summary>
    /// 建立啟用中的租戶與它的預設角色。
    /// </summary>
    /// <param name="name">租戶名稱。</param>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>新租戶的識別碼。</returns>
    Task<long> CreateTenantAsync(string name, CancellationToken cancellationToken);
}

namespace {{projectName.pascal}}.Api.Infrastructure;

/// <summary>
/// 可勾選能力的模組入口。模組的檔案隨能力加入專案時，啟動會自動找到並呼叫 <see cref="Register"/> 與 <see cref="MapEndpoints"/>，基礎程式不需要修改；
/// 取代基礎程式的預設實作時使用 <c>services.Replace(...)</c>。
/// </summary>
public interface IAppModule
{
    /// <summary>
    /// 註冊模組的服務。
    /// </summary>
    /// <param name="services">服務集合。</param>
    void Register(IServiceCollection services);

    /// <summary>
    /// 對應 Controller 以外的端點（例如 SignalR Hub）；大多數模組只用 Controller，不需要覆寫。
    /// </summary>
    /// <param name="endpoints">路由設定。</param>
    void MapEndpoints(IEndpointRouteBuilder endpoints)
    {
    }
}

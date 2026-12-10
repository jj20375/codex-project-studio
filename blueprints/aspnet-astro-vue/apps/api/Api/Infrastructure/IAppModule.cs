namespace {{projectName.pascal}}.Api.Infrastructure;

/// <summary>
/// 可勾選能力的模組入口。模組的檔案隨能力加入專案時，啟動會自動找到並呼叫 <see cref="Register"/>，基礎程式不需要修改；
/// 取代基礎程式的預設實作時使用 <c>services.Replace(...)</c>。
/// </summary>
public interface IAppModule
{
    /// <summary>
    /// 註冊模組的服務。
    /// </summary>
    /// <param name="services">服務集合。</param>
    void Register(IServiceCollection services);
}

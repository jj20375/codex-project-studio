using {{projectName.pascal}}.Api.Infrastructure;
using {{projectName.pascal}}.Api.Modules.PublicSite.Data;

namespace {{projectName.pascal}}.Api.Modules.PublicSite;

/// <summary>
/// 公開網站能力的入口：註冊最新消息的後台管理與公開讀取。
/// </summary>
public sealed class PublicSiteModule : IAppModule
{
    /// <inheritdoc />
    public void Register(IServiceCollection services)
    {
        services.AddOptions<PublicSiteSettings>().BindConfiguration(PublicSiteSettings.Section);
        services.AddScoped<INewsPostRepository, NewsPostRepository>();
        services.AddScoped<NewsPostsService>();
    }
}

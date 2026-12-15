using {{projectName.pascal}}.Api.Infrastructure;
using {{projectName.pascal}}.Api.Modules.Files.Data;

namespace {{projectName.pascal}}.Api.Modules.Files;

/// <summary>
/// 受控附件能力的入口：註冊附件規則、token 簽發、內建的檔案庫類型與孤兒檔案清理。業務模組要讓自己的資料可以掛附件時，
/// 另外註冊一個 <see cref="IFileOwnerPolicy"/>（例如 services.AddScoped&lt;IFileOwnerPolicy, QuoteFileOwner&gt;()）。
/// </summary>
public sealed class FilesModule : IAppModule
{
    /// <inheritdoc />
    public void Register(IServiceCollection services)
    {
        services.AddOptions<MediaSettings>().BindConfiguration(MediaSettings.Section);
        services.AddScoped<IFileRepository, FileRepository>();
        services.AddScoped<FileTokenService>();
        services.AddScoped<FilesService>();
        services.AddScoped<IFileOwnerPolicy, LibraryFileOwner>();
        services.AddHttpClient<FileCleaner>(client => client.Timeout = TimeSpan.FromSeconds(30));
        services.AddHostedService<FileCleanupService>();
    }
}

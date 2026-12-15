using {{projectName.pascal}}.Api.Infrastructure;
using {{projectName.pascal}}.Api.Modules.Notifications.Data;

namespace {{projectName.pascal}}.Api.Modules.Notifications;

/// <summary>
/// 站內通知能力的入口：註冊通知規則、給其他模組使用的 <see cref="INotificationSender"/> 與保留期限清理。
/// 業務資料要讓通知依資料範圍過濾時，另外註冊 <see cref="INotificationResourcePolicy"/>。
/// </summary>
public sealed class NotificationsModule : IAppModule
{
    /// <inheritdoc />
    public void Register(IServiceCollection services)
    {
        services.AddOptions<NotificationSettings>().BindConfiguration(NotificationSettings.Section);
        services.AddScoped<INotificationRepository, NotificationRepository>();
        services.AddScoped<NotificationsService>();
        services.AddScoped<INotificationSender>(provider => provider.GetRequiredService<NotificationsService>());
        services.AddSingleton<NotificationCleanupService>();
        services.AddHostedService(provider => provider.GetRequiredService<NotificationCleanupService>());
    }
}

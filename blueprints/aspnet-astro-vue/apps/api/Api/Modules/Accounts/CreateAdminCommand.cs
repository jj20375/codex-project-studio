using System.Text;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Tenancy;
using {{projectName.pascal}}.Api.Modules.Access;

namespace {{projectName.pascal}}.Api.Modules.Accounts;

/// <summary>
/// 建立第一個管理員帳號的命令列指令（npm run users:create-admin -- &lt;電子郵件&gt; [顯示名稱]）。
/// 密碼從終端機以不回顯方式輸入，不放在參數或 .env，避免留在 shell 歷史與設定檔裡。
/// </summary>
public static class CreateAdminCommand
{
    /// <summary>觸發這個指令的第一個參數。</summary>
    public const string Name = "create-admin";

    /// <summary>
    /// 執行指令。
    /// </summary>
    /// <param name="services">已建立好的服務容器。</param>
    /// <param name="args">指令名稱之後的參數：電子郵件與選填的顯示名稱。</param>
    /// <returns>結束碼：0 成功、1 失敗。</returns>
    public static async Task<int> RunAsync(IServiceProvider services, IReadOnlyList<string> args)
    {
        if (args.Count is < 1 or > 2)
        {
            await Console.Error.WriteLineAsync("用法：npm run users:create-admin -- <電子郵件> [顯示名稱]");
            return 1;
        }

        var password = ReadPassword("密碼（至少 12 字）：");
        if (!Console.IsInputRedirected && password != ReadPassword("再輸入一次："))
        {
            await Console.Error.WriteLineAsync("兩次輸入的密碼不同");
            return 1;
        }

        await using var scope = services.CreateAsyncScope();
        var service = scope.ServiceProvider.GetRequiredService<AccountsService>();
        var displayName = args.Count > 1 ? args[1] : "系統管理員";
        var request = await AdminRequestAsync(scope.ServiceProvider, args[0], displayName, password);
        var result = await service.CreateUserAsync(request, null, CancellationToken.None);
        var message = result.Outcome switch
        {
            CreateUserOutcome.Created when request.RoleId is null => $"已建立平台管理員帳號 {result.User?.Email}，請登入後建立租戶與各租戶的管理員",
            CreateUserOutcome.Created => $"已建立管理員帳號 {result.User?.Email}",
            CreateUserOutcome.EmailTaken => "這個電子郵件已經有帳號",
            CreateUserOutcome.InvalidPassword => $"密碼須為 {AccountsService.MinPasswordLength} 到 {AccountsService.MaxPasswordLength} 字",
            _ => "角色設定錯誤",
        };
        await (result.Outcome == CreateUserOutcome.Created ? Console.Out : Console.Error).WriteLineAsync(message);
        return result.Outcome == CreateUserOutcome.Created ? 0 : 1;
    }

    /// <summary>
    /// 決定管理員的角色：啟用多組織時建立不屬於任何租戶的平台管理員（只能管理租戶）；
    /// 否則先確保預設角色存在，再指派系統管理員角色與全租戶的資料範圍。
    /// </summary>
    /// <param name="services">這次指令的服務範圍。</param>
    /// <param name="email">電子郵件。</param>
    /// <param name="displayName">顯示名稱。</param>
    /// <param name="password">密碼。</param>
    /// <returns>新增帳號的請求。</returns>
    private static async Task<CreateUserRequest> AdminRequestAsync(IServiceProvider services, string email, string displayName, string password)
    {
        if (services.GetService<ITenantProvisioner>() is not null)
        {
            return new CreateUserRequest(email, displayName, password);
        }

        var roles = await services.GetRequiredService<RoleSeeder>().EnsureAsync(CancellationToken.None);
        return new CreateUserRequest(email, displayName, password, roles[SeedRoles.Admin], DataScope.Tenant);
    }

    /// <summary>
    /// 讀取密碼；互動終端機不回顯，輸入被導向（例如自動化腳本以管線傳入）時讀取一行。
    /// </summary>
    /// <param name="prompt">提示文字。</param>
    /// <returns>輸入的密碼。</returns>
    private static string ReadPassword(string prompt)
    {
        if (Console.IsInputRedirected)
        {
            return Console.ReadLine() ?? string.Empty;
        }

        Console.Write(prompt);
        var password = new StringBuilder();
        while (true)
        {
            var key = Console.ReadKey(intercept: true);
            if (key.Key == ConsoleKey.Enter)
            {
                break;
            }

            if (key.Key == ConsoleKey.Backspace)
            {
                if (password.Length > 0)
                {
                    password.Length--;
                }
            }
            else if (!char.IsControl(key.KeyChar))
            {
                password.Append(key.KeyChar);
            }
        }

        Console.WriteLine();
        return password.ToString();
    }
}

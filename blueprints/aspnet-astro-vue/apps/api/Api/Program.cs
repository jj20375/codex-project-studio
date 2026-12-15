// API 進入點：組裝資料庫、權限、業務模組與路由。啟動設定集中在這裡，業務規則放在 Modules/<功能>/ 的 Service。
using System.Text.Json;
using System.Text.Json.Serialization;
using {{projectName.pascal}}.Api.Infrastructure;
using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Infrastructure.Http;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;
using {{projectName.pascal}}.Api.Modules.Accounts;

// 命令列指令（建立管理員、套用 migration）不把參數交給設定系統，避免被當成設定值
var isCommand = args is [CreateAdminCommand.Name or MigrateCommand.Name, ..];
var builder = WebApplication.CreateBuilder(isCommand ? [] : args);

// 沒有指定 URL 時（例如 npm run dev:api）預設只聽本機；容器部署以 ASPNETCORE_URLS 指定，對外由反向代理轉送
if (string.IsNullOrEmpty(builder.Configuration["urls"]) && string.IsNullOrEmpty(builder.Configuration["ASPNETCORE_URLS"]))
{
    builder.WebHost.UseUrls("http://127.0.0.1:5080");
}

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddPublicHosting(builder.Configuration);
builder.Services.AddDatabase(builder.Configuration);
builder.Services.AddAppAuth(builder.Configuration);
builder.Services.AddModules();
// 列舉以 camelCase 字串傳遞（例如 "ok"），前後端契約可讀且不依賴數值順序
builder.Services.AddControllers()
    .AddJsonOptions(options => options.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase)));
// 所有錯誤回應都帶 errorCode；沒有指定的（欄位驗證、未登入、缺少權限、限流、例外）依狀態碼補上通用代號
builder.Services.AddProblemDetails(options => options.CustomizeProblemDetails = ApiProblems.AddDefaultErrorCode);

var app = builder.Build();

if (isCommand)
{
    return args[0] == MigrateCommand.Name
        ? await MigrateCommand.RunAsync(app.Services)
        : await CreateAdminCommand.RunAsync(app.Services, args[1..]);
}

// 反向代理帶的使用者 IP 要在限流與驗證之前換上
app.UsePublicHosting();
app.UseExceptionHandler();
// 401、403、429 等沒有內容的錯誤也回 ProblemDetails，前端用同一種格式處理
app.UseStatusCodePages();
// CORS（有設定允許來源時）、驗證、授權與限流，順序由 UseAppAuth 維持
app.UseAppAuth();
app.MapControllers();
// 勾選的能力在 Controller 以外的端點（例如即時推送的 Hub）
app.MapModules();

await app.RunAsync();
return 0;

// 讓整合測試的 WebApplicationFactory 能引用進入點
public partial class Program;

// API 進入點：組裝資料庫、業務模組與路由。啟動設定集中在這裡，業務規則放在 Modules/<功能>/ 的 Service。
using System.Text.Json;
using System.Text.Json.Serialization;
using {{projectName.pascal}}.Api.Infrastructure;
using {{projectName.pascal}}.Api.Infrastructure.Persistence;

var builder = WebApplication.CreateBuilder(args);

// 沒有指定 URL 時（例如 npm run dev:api）預設只聽本機；容器部署以 ASPNETCORE_URLS 指定，對外由反向代理轉送
if (string.IsNullOrEmpty(builder.Configuration["urls"]) && string.IsNullOrEmpty(builder.Configuration["ASPNETCORE_URLS"]))
{
    builder.WebHost.UseUrls("http://127.0.0.1:5080");
}

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddDatabase(builder.Configuration);
builder.Services.AddModules();
// 列舉以 camelCase 字串傳遞（例如 "ok"），前後端契約可讀且不依賴數值順序
builder.Services.AddControllers()
    .AddJsonOptions(options => options.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase)));
builder.Services.AddProblemDetails();

var app = builder.Build();

app.UseExceptionHandler();
app.MapControllers();

app.Run();

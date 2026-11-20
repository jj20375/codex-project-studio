/// <summary>API 進入點。</summary>
using MyApp.Application;

var builder = WebApplication.CreateBuilder(args);
// studio:services
var app = builder.Build();
app.Run();

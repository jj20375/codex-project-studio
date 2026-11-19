/// <summary>健康檢查端點，檔名沿用既有監控路徑。</summary>
namespace MyApp.Api.Controllers;

public class HealthCheck
{
    public string Get() => "ok";
}

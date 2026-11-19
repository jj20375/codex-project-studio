/// <summary>訂單 API，只透過 service 取得資料。</summary>
using MyApp.Application;

namespace MyApp.Api.Controllers;

public class OrdersController(OrderService service)
{
    // using MyApp.Infrastructure; 註解中的引用不算
    public string Get() => service.Describe();
}

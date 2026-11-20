/// <summary>{{name.pascal}} API，只透過 service 取得資料。</summary>
using {{project.rootNamespace}}.Application;

namespace {{project.rootNamespace}}.Api.Controllers;

public class {{name.pascal}}Controller({{name.pascal}}Service service)
{
    public string Get() => service.Describe();
}

/// <summary>{{name.pascal}} 新增與修改時的輸入檢查。</summary>
namespace {{project.rootNamespace}}.Application;

public class {{name.pascal}}Validator
{
    public bool IsValid(string value) => value.Length > 0;
}

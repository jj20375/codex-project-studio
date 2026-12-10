using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 把列舉存成英文小寫 snake_case 字串（例如 DepartmentTree 存成 department_tree），讀回時再轉成列舉。
/// 資料庫看得懂狀態的意思，也不會因為調整列舉順序而改變既有資料的意義。
/// 列舉屬性一律在 Entity 設定加上 <c>.HasConversion&lt;SnakeCaseEnumConverter&lt;TEnum&gt;&gt;().HasMaxLength(50)</c>。
/// 本檔為規範固定檔，修改需由負責人重新執行 studio lock。
/// </summary>
/// <typeparam name="TEnum">要轉換的列舉型別。</typeparam>
public sealed class SnakeCaseEnumConverter<TEnum>() : ValueConverter<TEnum, string>(
    value => SnakeCaseNamingConvention.ToSnakeCase(value.ToString()),
    text => Enum.Parse<TEnum>(text.Replace("_", string.Empty, StringComparison.Ordinal), true))
    where TEnum : struct, Enum;

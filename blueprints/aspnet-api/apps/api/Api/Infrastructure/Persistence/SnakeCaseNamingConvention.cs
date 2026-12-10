using System.Globalization;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Microsoft.EntityFrameworkCore.Metadata.Conventions;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 把資料表、欄位、主鍵、外鍵與索引名稱統一轉成 snake_case：C# 照常寫 PascalCase 屬性，資料庫一律是 snake_case，
/// 不必逐欄寫 HasColumnName，也讓不同語言的專案使用同一套資料庫命名。
/// 本檔為規範固定檔，修改需由負責人重新執行 studio lock。
/// </summary>
public sealed class SnakeCaseNamingConvention : IModelFinalizingConvention
{
    /// <inheritdoc />
    public void ProcessModelFinalizing(IConventionModelBuilder modelBuilder, IConventionContext<IConventionModelBuilder> context)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);

        // 先改全部資料表名稱，鍵與索引的預設名稱才會以新的表名組成
        foreach (var entityType in modelBuilder.Metadata.GetEntityTypes())
        {
            if (entityType.GetTableName() is { } table)
            {
                entityType.Builder.ToTable(ToSnakeCase(table));
            }
        }

        foreach (var entityType in modelBuilder.Metadata.GetEntityTypes())
        {
            foreach (var property in entityType.GetDeclaredProperties())
            {
                if (property.GetColumnName() is { } column)
                {
                    property.Builder.HasColumnName(ToSnakeCase(column));
                }
            }

            foreach (var key in entityType.GetDeclaredKeys())
            {
                if (key.GetName() is { } name)
                {
                    key.Builder.HasName(ToSnakeCase(name));
                }
            }

            foreach (var foreignKey in entityType.GetDeclaredForeignKeys())
            {
                if (foreignKey.GetConstraintName() is { } name)
                {
                    foreignKey.Builder.HasConstraintName(ToSnakeCase(name));
                }
            }

            foreach (var index in entityType.GetDeclaredIndexes())
            {
                if (index.GetDatabaseName() is { } name)
                {
                    index.Builder.HasDatabaseName(ToSnakeCase(name));
                }
            }
        }
    }

    /// <summary>
    /// 把 PascalCase 或 camelCase 名稱轉成 snake_case；已是 snake_case 的名稱維持不變。
    /// 連續大寫視為縮寫（例如 QRCode 轉成 qr_code），數字跟著前一個字。
    /// </summary>
    /// <param name="name">原始名稱。</param>
    /// <returns>snake_case 名稱。</returns>
    public static string ToSnakeCase(string name)
    {
        ArgumentNullException.ThrowIfNull(name);
        var builder = new StringBuilder(name.Length + 8);
        for (var index = 0; index < name.Length; index++)
        {
            var current = name[index];
            if (!char.IsUpper(current))
            {
                builder.Append(current);
                continue;
            }

            var previous = index > 0 ? name[index - 1] : '_';
            var next = index + 1 < name.Length ? name[index + 1] : '_';
            if (previous != '_' && (char.IsLower(previous) || char.IsDigit(previous) || (char.IsUpper(previous) && char.IsLower(next))))
            {
                builder.Append('_');
            }

            builder.Append(char.ToLower(current, CultureInfo.InvariantCulture));
        }

        return builder.ToString();
    }
}

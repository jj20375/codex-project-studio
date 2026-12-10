using Microsoft.EntityFrameworkCore;

namespace {{projectName.pascal}}.Api.Infrastructure.Persistence;

/// <summary>
/// 模組對整個資料模型的擴充（例如多組織替所有租戶資料表加上 tenant_id 與查詢過濾）；
/// 在各 Entity 設定之後套用，由 <see cref="AppDbContext"/> 自動找到。
/// </summary>
public interface IModelContributor
{
    /// <summary>
    /// 套用擴充。
    /// </summary>
    /// <param name="modelBuilder">資料模型。</param>
    /// <param name="context">目前的資料庫內容；查詢過濾器引用它的屬性時，每次查詢會讀到執行當下的值。</param>
    void Apply(ModelBuilder modelBuilder, AppDbContext context);
}

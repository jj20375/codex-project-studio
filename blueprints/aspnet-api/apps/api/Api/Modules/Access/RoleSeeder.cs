using {{projectName.pascal}}.Api.Modules.Access.Data;

namespace {{projectName.pascal}}.Api.Modules.Access;

/// <summary>
/// 預設角色的代號。角色名稱與權限之後由各租戶的管理員自行調整，程式只以代號辨識。
/// </summary>
public static class SeedRoles
{
    /// <summary>系統管理員：永遠擁有全部租戶權限，不能修改或刪除。</summary>
    public const string Admin = "admin";

    /// <summary>一般員工：建立時沒有任何權限，由管理員依產品需求勾選。</summary>
    public const string Staff = "staff";
}

/// <summary>
/// 建立目前租戶缺少的預設角色。可重複執行：只補建不存在的角色，不修改既有角色，也不補回管理員已收回的權限。
/// </summary>
/// <param name="repository">角色資料。</param>
/// <param name="timeProvider">時間來源。</param>
public sealed class RoleSeeder(IAccessRepository repository, TimeProvider timeProvider)
{
    /// <summary>預設角色：代號、名稱與說明。</summary>
    private static readonly (string Key, string Name, string Description)[] _roles =
    [
        (SeedRoles.Admin, "系統管理員", "擁有全部功能權限，不能修改或刪除"),
        (SeedRoles.Staff, "一般員工", "預設沒有任何權限，請依需求勾選"),
    ];

    /// <summary>
    /// 確保預設角色存在。
    /// </summary>
    /// <param name="cancellationToken">取消權杖。</param>
    /// <returns>代號對應的角色識別碼。</returns>
    public async Task<IReadOnlyDictionary<string, long>> EnsureAsync(CancellationToken cancellationToken)
    {
        var ids = new Dictionary<string, long>(StringComparer.Ordinal);
        foreach (var (key, name, description) in _roles)
        {
            var role = await repository.FindRoleBySeedKeyAsync(key, cancellationToken);
            if (role is null)
            {
                role = new RoleEntity { Name = name, Description = description, SeedKey = key, CreatedAt = timeProvider.GetUtcNow().UtcDateTime };
                await repository.AddRoleAsync(role, [], cancellationToken);
            }

            ids[key] = role.Id;
        }

        await repository.SaveChangesAsync(cancellationToken);
        return ids;
    }
}

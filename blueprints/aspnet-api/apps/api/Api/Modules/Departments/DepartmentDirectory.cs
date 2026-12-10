using {{projectName.pascal}}.Api.Infrastructure.Auth;
using {{projectName.pascal}}.Api.Modules.Departments.Data;

namespace {{projectName.pascal}}.Api.Modules.Departments;

/// <summary>
/// 部門與下層部門，供 department 與 department_tree 資料範圍使用。
/// </summary>
/// <param name="repository">部門資料。</param>
public sealed class DepartmentDirectory(IDepartmentRepository repository) : IDepartmentDirectory
{
    /// <inheritdoc />
    public Task<long?> DepartmentOfAsync(long userId, CancellationToken cancellationToken) => repository.DepartmentOfAsync(userId, cancellationToken);

    /// <inheritdoc />
    public async Task<IReadOnlySet<long>> SubtreeAsync(long departmentId, CancellationToken cancellationToken) =>
        Subtree(await repository.ListAsync(cancellationToken), departmentId);

    /// <summary>
    /// 從部門清單找出某部門與所有下層部門。
    /// </summary>
    /// <param name="departments">同一租戶的全部部門。</param>
    /// <param name="departmentId">起點部門。</param>
    /// <returns>部門識別碼，包含起點自己。</returns>
    public static HashSet<long> Subtree(IEnumerable<DepartmentEntity> departments, long departmentId)
    {
        var children = departments.Where(department => department.ParentId is not null).ToLookup(department => department.ParentId!.Value, department => department.Id);
        var result = new HashSet<long> { departmentId };
        var pending = new Queue<long>([departmentId]);
        while (pending.TryDequeue(out var current))
        {
            foreach (var child in children[current])
            {
                if (result.Add(child))
                {
                    pending.Enqueue(child);
                }
            }
        }

        return result;
    }
}

/// <summary>
/// 部門管理的權限。
/// </summary>
public sealed class DepartmentPermissionGroup : IPermissionGroup
{
    /// <summary>查看部門樹。</summary>
    public const string DepartmentRead = "department.read";

    /// <summary>新增部門。</summary>
    public const string DepartmentCreate = "department.create";

    /// <summary>修改部門名稱、類型、上層與啟用狀態。</summary>
    public const string DepartmentUpdate = "department.update";

    /// <inheritdoc />
    public IEnumerable<PermissionDefinition> Definitions =>
    [
        new(DepartmentRead, "部門", "查看"),
        new(DepartmentCreate, "部門", "新增"),
        new(DepartmentUpdate, "部門", "修改"),
    ];
}

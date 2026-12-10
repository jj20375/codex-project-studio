using System.ComponentModel.DataAnnotations;

namespace {{projectName.pascal}}.Api.Modules.Departments;

/// <summary>
/// 部門樹的一個節點。
/// </summary>
/// <param name="Id">識別碼。</param>
/// <param name="ParentId">上層部門。</param>
/// <param name="Type">部門類型代號。</param>
/// <param name="Name">名稱。</param>
/// <param name="IsActive">是否啟用。</param>
public sealed record DepartmentResponse(long Id, long? ParentId, string Type, string Name, bool IsActive);

/// <summary>
/// 新增或修改部門的請求。
/// </summary>
/// <param name="ParentId">上層部門；最上層為 null。不能移到自己或自己的下層。</param>
/// <param name="Type">部門類型代號（例如 region、store）。</param>
/// <param name="Name">名稱，同一上層內不可重複。</param>
/// <param name="IsActive">是否啟用。</param>
public sealed record SaveDepartmentRequest(
    long? ParentId,
    [Required(ErrorMessage = "請填寫部門類型"), RegularExpression("^[a-z][a-z0-9_]{0,49}$", ErrorMessage = "部門類型須為英文小寫、數字與底線")] string Type,
    [Required(ErrorMessage = "請填寫部門名稱"), StringLength(100, MinimumLength = 1, ErrorMessage = "部門名稱須為 1 到 100 字")] string Name,
    bool IsActive = true);

/// <summary>
/// 調整帳號所屬部門的請求。
/// </summary>
/// <param name="DepartmentId">部門；null 代表不屬於任何部門。</param>
public sealed record SetUserDepartmentRequest(long? DepartmentId);

/// <summary>
/// 帳號與它的所屬部門。
/// </summary>
/// <param name="UserId">帳號。</param>
/// <param name="DepartmentId">部門；沒有部門為 null。</param>
public sealed record UserDepartmentResponse(long UserId, long? DepartmentId);

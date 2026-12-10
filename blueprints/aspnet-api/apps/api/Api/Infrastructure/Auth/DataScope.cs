using System.Text.Json.Serialization;

namespace {{projectName.pascal}}.Api.Infrastructure.Auth;

/// <summary>
/// 資料範圍：與功能權限分開計算，決定看得到哪些資料。存進資料庫為 own、department、department_tree、tenant。
/// 依範圍由小到大排列，授予者不可給出比自己大的範圍；API 與資料庫都使用同一組 snake_case 值。
/// </summary>
public enum DataScope
{
    /// <summary>只有自己建立或負責的資料。</summary>
    [JsonStringEnumMemberName("own")]
    Own,

    /// <summary>所屬部門的資料；沒有部門時退回 <see cref="Own"/>。</summary>
    [JsonStringEnumMemberName("department")]
    Department,

    /// <summary>所屬部門與所有下層部門的資料；沒有部門時退回 <see cref="Own"/>。</summary>
    [JsonStringEnumMemberName("department_tree")]
    DepartmentTree,

    /// <summary>整個租戶（沒有啟用多組織時為全系統）的資料。</summary>
    [JsonStringEnumMemberName("tenant")]
    Tenant,
}

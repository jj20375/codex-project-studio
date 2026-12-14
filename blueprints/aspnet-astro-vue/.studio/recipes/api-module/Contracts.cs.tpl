using System.ComponentModel.DataAnnotations;

namespace {{projectName.pascal}}.Api.Modules.{{name.pascal}};

/// <summary>
/// 新增 {{name.pascal}} 的輸入契約；欄位驗證在 API 邊界完成。
/// </summary>
/// <param name="Name">名稱。</param>
public sealed record {{name.pascal}}Request([Required(ErrorMessage = "請填寫名稱"), StringLength(100, MinimumLength = 1, ErrorMessage = "名稱須為 1 到 100 字")] string Name);

/// <summary>
/// {{name.pascal}} 的回應契約。
/// </summary>
/// <param name="Id">識別碼。</param>
/// <param name="Name">名稱。</param>
/// <param name="CreatedAt">建立時間（UTC）。</param>
/// <param name="UpdatedAt">最後更新時間（UTC）。</param>
public sealed record {{name.pascal}}Response(long Id, string Name, DateTime CreatedAt, DateTime UpdatedAt);

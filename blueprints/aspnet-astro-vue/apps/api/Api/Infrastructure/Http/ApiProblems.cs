using Microsoft.AspNetCore.Mvc;

namespace {{projectName.pascal}}.Api.Infrastructure.Http;

/// <summary>
/// 錯誤回應的統一格式：一律是 ProblemDetails，並固定帶 errorCode 擴充欄位（「資源.原因」的 snake_case，例如 user.not_found）。
/// title 是給使用者看的繁中說明；前端依 errorCode 決定文案與處理方式，不比對 title 文字。
/// </summary>
public static class ApiProblems
{
    /// <summary>ProblemDetails 擴充欄位的名稱，前端契約依賴這個名稱，不可更改。</summary>
    public const string ErrorCodeKey = "errorCode";

    /// <summary>
    /// 回傳帶 errorCode 的錯誤回應。
    /// </summary>
    /// <param name="controller">目前的 Controller。</param>
    /// <param name="status">HTTP 狀態碼。</param>
    /// <param name="errorCode">錯誤代號，格式為「資源.原因」的 snake_case。</param>
    /// <param name="title">給使用者看的說明，不含路徑、憑證或 SQL。</param>
    /// <returns>ProblemDetails 錯誤回應。</returns>
    public static ObjectResult Fail(this ControllerBase controller, int status, string errorCode, string title)
    {
        ArgumentNullException.ThrowIfNull(controller);
        var result = controller.Problem(statusCode: status, title: title);
        if (result.Value is ProblemDetails details)
        {
            details.Extensions[ErrorCodeKey] = errorCode;
        }

        return result;
    }

    /// <summary>
    /// 沒有指定 errorCode 的錯誤（例如欄位驗證失敗、未登入、缺少權限、限流、未預期的例外）依狀態碼補上通用代號，
    /// 前端因此對所有錯誤都能以同一種方式判斷。於 AddProblemDetails 設定。
    /// </summary>
    /// <param name="context">產生中的錯誤回應。</param>
    public static void AddDefaultErrorCode(ProblemDetailsContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (!context.ProblemDetails.Extensions.ContainsKey(ErrorCodeKey))
        {
            context.ProblemDetails.Extensions[ErrorCodeKey] = DefaultCode(context.ProblemDetails.Status ?? context.HttpContext.Response.StatusCode);
        }
    }

    /// <summary>
    /// 依狀態碼取得通用錯誤代號。
    /// </summary>
    /// <param name="status">HTTP 狀態碼。</param>
    /// <returns>通用錯誤代號。</returns>
    public static string DefaultCode(int status) => status switch
    {
        StatusCodes.Status400BadRequest => "request.invalid",
        StatusCodes.Status401Unauthorized => "auth.unauthenticated",
        StatusCodes.Status403Forbidden => "auth.forbidden",
        StatusCodes.Status404NotFound => "resource.not_found",
        StatusCodes.Status409Conflict => "resource.conflict",
        StatusCodes.Status429TooManyRequests => "request.rate_limited",
        >= StatusCodes.Status500InternalServerError => "server.error",
        _ => "request.failed",
    };
}

using Microsoft.AspNetCore.Mvc;
using {{projectName.pascal}}.Api.Infrastructure.Http;

namespace {{projectName.pascal}}.Api.Modules.Access;

/// <summary>
/// 把授權管理的失敗結果轉成 HTTP 回應，各 Controller 共用同一套狀態碼。
/// </summary>
public static class AccessProblems
{
    /// <summary>
    /// 轉成錯誤回應（ProblemDetails）。
    /// </summary>
    /// <param name="controller">目前的 Controller。</param>
    /// <param name="result">失敗結果。</param>
    /// <returns>404、403、409 或 400 的錯誤回應，帶結果的錯誤代號（未指定時依狀態碼給通用代號）。</returns>
    public static ObjectResult ToProblem(this ControllerBase controller, AccessResult result)
    {
        ArgumentNullException.ThrowIfNull(controller);
        ArgumentNullException.ThrowIfNull(result);
        var status = result.Outcome switch
        {
            AccessOutcome.NotFound => StatusCodes.Status404NotFound,
            AccessOutcome.Forbidden => StatusCodes.Status403Forbidden,
            AccessOutcome.Conflict => StatusCodes.Status409Conflict,
            _ => StatusCodes.Status400BadRequest,
        };
        return controller.Fail(status, result.ErrorCode ?? ApiProblems.DefaultCode(status), result.Message ?? "無法完成這個操作");
    }
}

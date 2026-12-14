using System.Net.Http.Json;
using System.Text.Json;

namespace {{projectName.pascal}}.Api.Tests;

/// <summary>整合測試用的 JSON 呼叫輔助：送出內容、讀回 JsonElement。</summary>
internal static class JsonClientExtensions
{
    /// <summary>
    /// 送出 JSON 並回傳回應。
    /// </summary>
    /// <param name="client">用戶端。</param>
    /// <param name="method">HTTP 方法。</param>
    /// <param name="url">路徑。</param>
    /// <param name="body">要送出的內容；GET 不需要。</param>
    /// <returns>回應。</returns>
    public static Task<HttpResponseMessage> SendJsonAsync(this HttpClient client, HttpMethod method, string url, object? body = null) =>
        client.SendAsync(new HttpRequestMessage(method, url) { Content = body is null ? null : JsonContent.Create(body) }, TestContext.Current.CancellationToken);

    /// <summary>讀出回應的 JSON 內容。</summary>
    /// <param name="response">回應。</param>
    /// <returns>JSON 內容。</returns>
    public static async Task<JsonElement> ReadJsonAsync(this HttpResponseMessage response) =>
        await response.Content.ReadFromJsonAsync<JsonElement>(TestContext.Current.CancellationToken);

    /// <summary>讀出 ProblemDetails 的標題（使用者看到的錯誤訊息）。</summary>
    /// <param name="response">回應。</param>
    /// <returns>標題。</returns>
    public static async Task<string?> ReadProblemTitleAsync(this HttpResponseMessage response) =>
        (await response.ReadJsonAsync()).GetProperty("title").GetString();

    /// <summary>讀出 ProblemDetails 的錯誤代號（前端依它決定處理方式）。</summary>
    /// <param name="response">回應。</param>
    /// <returns>錯誤代號；缺少時為 null。</returns>
    public static async Task<string?> ReadErrorCodeAsync(this HttpResponseMessage response) =>
        (await response.ReadJsonAsync()).TryGetProperty("errorCode", out var code) ? code.GetString() : null;
}

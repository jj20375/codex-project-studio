/** @file 呼叫後端 API 的共用工具：送出請求、把錯誤回應（ProblemDetails）轉成帶錯誤代號的 ApiError；各 *Api.ts 都經由這裡，元件不直接處理錯誤格式。 */

/** 後端錯誤回應（RFC 9457 ProblemDetails）中前端會用到的欄位。 */
interface ProblemDetails {
  /** 錯誤代號，格式為「資源.原因」（例如 status.unavailable）；後端對所有錯誤都會提供。 */
  errorCode?: string;
  /** 給使用者看的說明。 */
  title?: string;
}

/** 後端回應的錯誤；畫面依 errorCode 決定處理方式，不比對訊息文字。 */
export class ApiError extends Error {
  /** HTTP 狀態碼。 */
  readonly status: number;
  /** 後端的錯誤代號（「資源.原因」）；回應不是 ProblemDetails 時為 null。 */
  readonly errorCode: string | null;

  /**
   * @param input 狀態碼、錯誤代號與使用者看得懂的訊息。
   */
  constructor({
    status,
    errorCode = null,
    message,
  }: {
    status: number;
    errorCode?: string | null;
    message: string;
  }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errorCode = errorCode;
  }
}

/**
 * 以 GET 取得 JSON；失敗時拋出 ApiError。
 * @param input 同源路徑（例如 /api/status）、找不到說明時的預設訊息與取消用的訊號。
 * @returns 回應內容，交給呼叫端驗證格式。
 */
export async function getJson({
  url,
  fallback,
  signal,
}: {
  url: string;
  fallback: string;
  signal?: AbortSignal;
}): Promise<unknown> {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (response.ok) return response.json();
  let problem: ProblemDetails = {};
  try {
    problem = (await response.json()) as ProblemDetails;
  } catch {
    // 不是 ProblemDetails（例如反向代理的錯誤頁），使用預設訊息
  }
  throw new ApiError({
    status: response.status,
    errorCode: problem.errorCode ?? null,
    message: problem.title ?? fallback,
  });
}

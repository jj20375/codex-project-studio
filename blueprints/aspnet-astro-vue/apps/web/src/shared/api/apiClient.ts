/** @file 呼叫後端 API 的共用工具：送出 JSON 請求、自動帶上 access token、遇到 401 時先換發一次再重試，並把後端的錯誤回應（ProblemDetails）轉成給使用者看的訊息與錯誤代號（errorCode）。各 *Api.ts 都經由這裡，元件不直接組網址或處理錯誤格式。 */
import { apiUrl } from './apiBase';
import { getAccessToken, refreshSession } from '@/shared/session/sessionStore';

/** 後端錯誤回應（ProblemDetails）中畫面會用到的欄位。 */
interface ProblemDetails {
  /** 錯誤代號，格式為「資源.原因」（例如 user.not_found）；後端對所有錯誤都會提供。 */ errorCode?: string;
  /** 錯誤說明；業務錯誤由後端提供繁體中文。 */ title?: string;
  /** 欄位驗證錯誤，鍵為欄位名稱。 */ errors?: Record<string, string[]>;
}

/** 限流沒有自訂說明，由前端提供訊息。 */
const tooManyRequests = '嘗試次數過多，請稍後再試';

/** 後端回應的錯誤，帶著 HTTP 狀態碼與錯誤代號；畫面依 errorCode 決定處理方式（例如 auth.session_expired 回登入頁），不比對訊息文字。 */
export class ApiError extends Error {
  /** HTTP 狀態碼。 */
  readonly status: number;
  /** 後端的錯誤代號（「資源.原因」）；網路錯誤或回應無法解析時為 null。 */
  readonly errorCode: string | null;

  /**
   * @param input 狀態碼、錯誤代號與使用者看得懂的訊息。
   */
  constructor({ status, errorCode = null, message }: { status: number; errorCode?: string | null; message: string }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errorCode = errorCode;
  }
}

/**
 * 從錯誤回應取出錯誤代號與給使用者看的訊息：欄位驗證錯誤優先，其次是後端的說明。
 * @param input 回應與找不到說明時的預設訊息。
 * @returns 帶狀態碼、錯誤代號與訊息的錯誤。
 */
export async function readApiError({ response, fallback }: { response: Response; fallback: string }): Promise<ApiError> {
  let problem: ProblemDetails = {};
  try {
    problem = (await response.json()) as ProblemDetails;
  } catch {
    // 不是 ProblemDetails（例如反向代理的錯誤頁），使用預設訊息
  }
  const fieldError = Object.values(problem.errors ?? {}).flat()[0];
  const message = response.status === 429 ? tooManyRequests : fieldError ?? problem.title ?? fallback;
  return new ApiError({ status: response.status, errorCode: problem.errorCode ?? null, message });
}

/**
 * 送出一個 JSON 請求並讀回 JSON 結果；失敗時丟出帶有使用者可讀訊息的 ApiError。
 * 請求會帶上目前的 access token；收到 401（沒有 token 或已過期）時，先用 refresh token 換發一次再重試，
 * 換發也失敗才丟出 401，畫面應回到登入頁。
 * @param input 路徑、方法、要送出的內容、取消用的訊號與失敗時的預設訊息。
 * @returns 解析後的回應內容；204 沒有內容時為 undefined（呼叫端以 Promise<void> 宣告）。
 */
export async function requestJson<T>({ url, method = 'GET', body, signal, fallback }: {
  /** API 路徑，例如 /api/departments。 */ url: string;
  /** HTTP 方法，預設 GET。 */ method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** 要序列化成 JSON 的內容；GET 不需要。 */ body?: unknown;
  /** 取消用的訊號。 */ signal?: AbortSignal;
  /** 後端沒有提供說明時顯示的訊息。 */ fallback: string;
}): Promise<T> {
  const send = (): Promise<Response> => {
    const headers: Record<string, string> = { accept: 'application/json' };
    const token = getAccessToken();
    if (token !== null) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(apiUrl(url), { method, signal, credentials: 'include', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  };
  let response = await send();
  if (response.status === 401 && (await refreshSession()) !== null) response = await send();
  if (!response.ok) throw await readApiError({ response, fallback });
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/**
 * 把捕捉到的錯誤轉成給使用者看的訊息；ApiError 已是後端提供的說明，其他錯誤使用預設訊息，不顯示技術細節。
 * @param input 捕捉到的錯誤與預設訊息。
 * @returns 錯誤訊息。
 */
export function errorMessage({ reason, fallback }: { reason: unknown; fallback: string }): string {
  return reason instanceof ApiError ? reason.message : fallback;
}

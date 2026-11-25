/** @file 員工登入相關 API 的封裝：登入、登出與取得目前登入者。登入狀態存在後端設定的 HttpOnly Cookie，前端不保存任何權杖。 */

/** 目前登入者，對應後端 CurrentUserResponse。 */
export interface CurrentUser {
  /** 識別碼。 */ id: number;
  /** 電子郵件。 */ email: string;
  /** 顯示名稱。 */ displayName: string;
  /** 角色代號。 */ role: string;
  /** 角色擁有的權限，用來決定畫面要顯示哪些功能；真正的權限檢查一律在後端。 */ permissions: string[];
}

/** 後端錯誤回應（ProblemDetails）中畫面會用到的欄位。 */
interface ProblemDetails {
  /** 錯誤說明；帳號相關的錯誤由後端提供繁體中文。 */ title?: string;
  /** 欄位驗證錯誤，鍵為欄位名稱。 */ errors?: Record<string, string[]>;
}

/** 限流沒有自訂說明，由前端提供訊息。 */
const tooManyRequests = '嘗試次數過多，請稍後再試';

/**
 * 從錯誤回應取出給使用者看的訊息：欄位驗證錯誤優先，其次是後端的說明。
 * @param input 回應與找不到說明時的預設訊息。
 * @returns 錯誤訊息。
 */
async function errorMessage({ response, fallback }: { response: Response; fallback: string }): Promise<string> {
  if (response.status === 429) return tooManyRequests;
  try {
    const problem = (await response.json()) as ProblemDetails;
    const fieldError = Object.values(problem.errors ?? {}).flat()[0];
    return fieldError ?? problem.title ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * 以電子郵件與密碼登入；成功後瀏覽器會帶著登入 Cookie。
 * @param input 帳號、密碼與取消用的訊號。
 * @returns 登入者資料。
 */
export async function loginApi({ email, password, signal }: { email: string; password: string; signal?: AbortSignal }): Promise<CurrentUser> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    signal,
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(await errorMessage({ response, fallback: `登入失敗（${response.status}）` }));
  return (await response.json()) as CurrentUser;
}

/** 登出並清除登入 Cookie。 */
export async function logoutApi(): Promise<void> {
  const response = await fetch('/api/auth/logout', { method: 'POST' });
  if (!response.ok) throw new Error(`登出失敗（${response.status}）`);
}

/**
 * 取得目前登入者。
 * @param input 取消用的訊號。
 * @returns 登入者資料；未登入時為 null。
 */
export async function fetchCurrentUserApi({ signal }: { signal?: AbortSignal } = {}): Promise<CurrentUser | null> {
  const response = await fetch('/api/auth/me', { signal, headers: { accept: 'application/json' } });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`無法取得登入狀態（${response.status}）`);
  return (await response.json()) as CurrentUser;
}

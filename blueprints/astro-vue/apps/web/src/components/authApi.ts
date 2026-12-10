/** @file 員工登入相關 API 的封裝：登入、登出、還原登入狀態與取得目前登入者。access token 只放記憶體（見 sessionStore），refresh token 只在後端設定的 HttpOnly Cookie，前端程式碰不到。 */
import { apiUrl } from './apiBase';
import { ApiError, readApiError, requestJson } from './apiClient';
import type { CurrentUser, SessionResponse } from './authTypes';
import { clearSession, getAccessToken, refreshSession, setSession } from './sessionStore';

export type { CurrentUser, SessionResponse } from './authTypes';

/**
 * 以電子郵件與密碼登入；成功後 access token 存進記憶體，refresh token 由瀏覽器收進 HttpOnly Cookie。
 * @param input 帳號、密碼與取消用的訊號。
 * @returns 登入者資料。
 */
export async function loginApi({ email, password, signal }: { email: string; password: string; signal?: AbortSignal }): Promise<CurrentUser> {
  const response = await fetch(apiUrl('/api/auth/login'), {
    method: 'POST',
    signal,
    credentials: 'include',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new ApiError({ status: response.status, message: await readApiError({ response, fallback: `登入失敗（${response.status}）` }) });
  const session = (await response.json()) as SessionResponse;
  setSession(session);
  return session.user;
}

/** 登出：後端撤銷這次登入並清除 Cookie，記憶體中的 access token 一併清掉。後端沒有回應時仍會清掉本機的 token。 */
export async function logoutApi(): Promise<void> {
  try {
    const response = await fetch(apiUrl('/api/auth/logout'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'fetch' },
    });
    if (!response.ok) throw new ApiError({ status: response.status, message: `登出失敗（${response.status}）` });
  } finally {
    clearSession();
  }
}

/**
 * 還原登入狀態：頁面剛載入時記憶體裡沒有 access token，要用 Cookie 裡的 refresh token 換一張；已經有 token 就直接查詢目前登入者。
 * @returns 登入者資料；沒有登入或登入已失效時為 null。
 */
export async function restoreSessionApi(): Promise<CurrentUser | null> {
  if (getAccessToken() === null) return (await refreshSession())?.user ?? null;
  return fetchCurrentUserApi();
}

/**
 * 取得目前登入者；access token 過期時會自動換發一次。
 * @param input 取消用的訊號。
 * @returns 登入者資料；未登入或登入已失效時為 null。
 */
export async function fetchCurrentUserApi({ signal }: { signal?: AbortSignal } = {}): Promise<CurrentUser | null> {
  try {
    return await requestJson<CurrentUser>({ url: '/api/auth/me', signal, fallback: '無法取得登入狀態' });
  } catch (reason) {
    if (reason instanceof ApiError && reason.status === 401) return null;
    throw reason;
  }
}

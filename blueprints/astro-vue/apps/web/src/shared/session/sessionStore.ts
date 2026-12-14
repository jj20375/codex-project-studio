/** @file 登入狀態的記憶體保管與換發：access token 只放在這個模組的變數裡（頁面重新整理就消失，不存 localStorage、sessionStorage 或任何其他地方）；需要時用 HttpOnly Cookie 裡的 refresh token 向後端換發新的。同一時間只會有一次換發，所有等待的請求共用它的結果。 */
import { apiUrl } from '@/shared/api/apiBase';
import type { SessionResponse } from '@/shared/types/authTypes';

/** 換發時後端回 409（另一個分頁剛換發過）要等多久再試一次，毫秒。 */
const retryDelayMs = 300;

/** 目前的 access token；尚未登入或頁面剛載入時為 null。 */
let accessToken: string | null = null;
/** 進行中的換發；沒有進行中的換發為 null。 */
let inflight: Promise<SessionResponse | null> | null = null;

/**
 * 取得目前的 access token。
 * @returns token；尚未登入或頁面剛載入時為 null。
 */
export function getAccessToken(): string | null {
  return accessToken;
}

/**
 * 記下登入或換發成功的 access token。
 * @param session 後端回傳的內容。
 */
export function setSession(session: SessionResponse): void {
  accessToken = session.accessToken;
}

/** 清掉記憶體中的 access token（登出、或換發失敗代表登入已失效）。 */
export function clearSession(): void {
  accessToken = null;
}

/**
 * 用 Cookie 裡的 refresh token 換發新的 access token。同時有多個請求遇到 401 時只會送出一次換發。
 * @returns 新的登入內容；沒有登入或登入已失效時為 null（此時記憶體中的 token 已清掉，畫面應回到登入頁）。
 * @throws 網路中斷等無法取得回應的情況，由呼叫端決定怎麼顯示。
 */
export function refreshSession(): Promise<SessionResponse | null> {
  inflight ??= requestRefresh().finally(() => {
    inflight = null;
  });
  return inflight;
}

/**
 * 實際送出換發請求；後端回 409 表示同一個 token 剛被另一個分頁換發過，瀏覽器的 Cookie 馬上會是新的，稍後重試一次。
 * 自訂標頭是後端用來擋跨站請求偽造的條件，不能省略。
 */
async function requestRefresh(): Promise<SessionResponse | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(apiUrl('/api/auth/refresh'), {
      method: 'POST',
      credentials: 'include',
      headers: { accept: 'application/json', 'X-Requested-With': 'fetch' },
    });
    if (response.status === 409 && attempt === 0) {
      await new Promise(resolve => setTimeout(resolve, retryDelayMs));
      continue;
    }
    if (!response.ok) {
      clearSession();
      return null;
    }
    const session = (await response.json()) as SessionResponse;
    setSession(session);
    return session;
  }
  clearSession();
  return null;
}

/** @file 同一頁的多個元件共用一次登入狀態查詢；權限判斷只決定畫面顯示什麼，真正的檢查在後端。 */
import { restoreSessionApi, type CurrentUser } from '@/shared/api/authApi';
import { appPath } from '@/shared/routing/appPath';

/** 這一頁的登入狀態查詢；第一次呼叫時才送出。 */
let pending: Promise<CurrentUser | null> | null = null;

/**
 * 取得目前登入者；同一頁只向後端查詢一次。
 * @returns 登入者；未登入或登入已失效時為 null。
 */
export function loadCurrentUser(): Promise<CurrentUser | null> {
  pending ??= restoreSessionApi().catch(reason => {
    pending = null;
    throw reason;
  });
  return pending;
}

/**
 * 登入者是否擁有某個權限。
 * @param input 登入者與權限代號。
 * @returns 擁有時為 true。
 */
export function can({ user, permission }: { user: CurrentUser | null; permission: string }): boolean {
  return user?.permissions.includes(permission) ?? false;
}

/**
 * 管理頁共用：取得登入者，未登入時導向登入頁。
 * @returns 登入者；已導向登入頁時為 null。
 */
export async function requireCurrentUser(): Promise<CurrentUser | null> {
  const user = await loadCurrentUser();
  if (user === null) window.location.assign(appPath('/login'));
  return user;
}

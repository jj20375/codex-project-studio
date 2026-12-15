/** @file API 位址的設定：前端與 API 可以在同一個網域（同源，預設）或同一個主網域的不同子網域。位址只由環境變數 PUBLIC_API_BASE_URL 決定，元件與各 *Api.ts 不自己組網址。 */
import { basePath } from '@/shared/routing/appPath';

/** API 的位址；沒有設定時為同源，掛在子路徑（例如 /my-app）時 API 也在同一個前綴下。 */
const baseUrl = (import.meta.env.PUBLIC_API_BASE_URL ?? '').replace(/\/+$/, '') || basePath;

/**
 * 把 API 路徑轉成實際要請求的網址。
 * @param path 以 / 開頭的 API 路徑，例如 /api/auth/me。
 * @returns 同源時為原路徑；設定了 API 位址時為完整網址。
 */
export function apiUrl(path: string): string {
  return `${baseUrl}${path}`;
}

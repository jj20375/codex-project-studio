/** @file 站內網址的組合：專案可能掛在網域根目錄，也可能掛在子路徑（例如 /my-app，由建置時的 OUTER_BASE_PATH 決定）。站內連結與頁面跳轉一律經過這裡，不直接寫 '/admin'。 */

/** 對外路徑前綴；掛在根目錄時為空字串，否則為 /my-app 這種不含結尾斜線的路徑。 */
export const basePath = import.meta.env.BASE_URL.replace(/\/+$/, '');

/** 勾選公開網站能力時存在的網站設定；用來判斷網站首頁是不是對外首頁。 */
const publicSite = Object.keys(import.meta.glob('../site/siteConfig.ts', { eager: true })).length > 0;

/** 登入後前往的首頁（站內路徑）：有公開網站時網站首頁是對外首頁，登入後改到後台。 */
export const homePath = publicSite ? '/admin' : '/';

/**
 * 把站內路徑轉成實際網址。
 * @param path 以 / 開頭的站內路徑，例如 /admin/users。
 * @returns 加上對外前綴的路徑，例如 /my-app/admin/users。
 */
export function appPath(path: string): string {
  return `${basePath}${path}`;
}

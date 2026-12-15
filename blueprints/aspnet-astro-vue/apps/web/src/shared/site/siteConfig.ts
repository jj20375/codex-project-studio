/** @file 公開網站的基本設定（公開網站能力）：網站名稱、預設描述與頂端選單只在這裡定義，公開版型、sitemap 與 robots 共用。對外網址由建置時的 PUBLIC_SITE_URL 決定（Astro 的 site 設定）。 */

/** 公開網站頂端選單的一個項目。 */
export interface PublicNavLink {
  /** 站內路徑（以 / 開頭、不含對外前綴）。 */ href: string;
  /** 顯示文字。 */ label: string;
}

/** 網站名稱，顯示在標題與 Open Graph。 */
export const siteName = '{{projectName}}';

/** 沒有另外指定時使用的頁面描述（搜尋結果的摘要）。 */
export const siteDescription = '{{projectName}} 官方網站';

/** 頂端選單；新增公開頁面時一併加到這裡與 publicPages。 */
export const publicNav: PublicNavLink[] = [
  { href: '/', label: '首頁' },
  { href: '/news/', label: '最新消息' },
  { href: '/about/', label: '關於我們' },
];

/** 列進 sitemap.xml 的公開頁面；後台、登入與通知頁不列入。 */
export const publicPages: string[] = ['/', '/news/', '/about/'];

/** robots.txt 排除的路徑（後台與只給登入者的頁面）。 */
export const privatePaths: string[] = ['/admin/', '/login/', '/notifications/'];

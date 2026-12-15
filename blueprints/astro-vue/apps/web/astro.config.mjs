/** @file Astro 設定：靜態輸出搭配 Vue 元件；開發時把 /api 轉給本機 API（含即時推送的 WebSocket）、/media 轉給本機檔案服務（勾選受控附件時），維持與正式環境相同的同源路徑。對外路徑前綴由建置時的 OUTER_BASE_PATH 決定（部署腳本帶入）；公開網站的對外網址由 PUBLIC_SITE_URL 決定（canonical、sitemap 使用）。 */
import { defineConfig } from 'astro/config';
import vue from '@astrojs/vue';

/** 本機 API 位址，可用環境變數覆寫。 */
const apiTarget = process.env.API_URL ?? 'http://127.0.0.1:5080';
/** 本機檔案服務位址（apps/media-server，勾選受控附件能力時才有），可用環境變數覆寫。 */
const mediaTarget = process.env.MEDIA_URL ?? 'http://127.0.0.1:5100';
/** 對外路徑前綴：留空代表掛在網域根目錄；共用網域時為 /my-app 這種不含結尾斜線的路徑。 */
const basePath = process.env.OUTER_BASE_PATH ?? '';
if (basePath && !/^(?:\/[a-z0-9_-]+)+$/.test(basePath)) {
  throw new Error(`OUTER_BASE_PATH 須留空，或是以 / 開頭、由小寫英數、連字號或底線組成、不含結尾斜線的路徑，目前是：${basePath}`);
}
/** 公開網站的對外網址（只含通訊協定與網域，例如 https://www.example.com）；留空時不輸出 canonical 與 sitemap 的絕對網址。 */
const siteUrl = process.env.PUBLIC_SITE_URL ?? '';
if (siteUrl && !/^https?:\/\/[^/\s]+$/.test(siteUrl)) {
  throw new Error(`PUBLIC_SITE_URL 須留空，或是 https://www.example.com 這種只含通訊協定與網域、不含路徑與結尾斜線的網址，目前是：${siteUrl}`);
}

export default defineConfig({
  output: 'static',
  site: siteUrl || undefined,
  base: basePath || '/',
  integrations: [vue()],
  server: { host: '127.0.0.1', port: 4321 },
  vite: {
    // 有前綴時開發伺服器的 API 路徑也帶前綴，轉給 API 前剝掉，API 本身不需要知道前綴
    server: {
      proxy: {
        [`${basePath}/api`]: { target: apiTarget, changeOrigin: false, ws: true, rewrite: path => path.slice(basePath.length) },
        [`${basePath}/media`]: { target: mediaTarget, changeOrigin: false, rewrite: path => path.slice(basePath.length) },
      },
    },
  },
});

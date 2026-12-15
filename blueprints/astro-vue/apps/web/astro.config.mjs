/** @file Astro 設定：靜態輸出搭配 Vue 元件；開發時把 /api 轉給本機 API、/media 轉給本機檔案服務（勾選受控附件時），維持與正式環境相同的同源路徑。對外路徑前綴由建置時的 OUTER_BASE_PATH 決定（部署腳本帶入）。 */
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

export default defineConfig({
  output: 'static',
  base: basePath || '/',
  integrations: [vue()],
  server: { host: '127.0.0.1', port: 4321 },
  vite: {
    // 有前綴時開發伺服器的 API 路徑也帶前綴，轉給 API 前剝掉，API 本身不需要知道前綴
    server: {
      proxy: {
        [`${basePath}/api`]: { target: apiTarget, changeOrigin: false, rewrite: path => path.slice(basePath.length) },
        [`${basePath}/media`]: { target: mediaTarget, changeOrigin: false, rewrite: path => path.slice(basePath.length) },
      },
    },
  },
});

/** @file Astro 設定：靜態輸出搭配 Vue 元件；開發時把 /api 轉給本機 API，維持與正式環境相同的同源路徑。 */
import { defineConfig } from 'astro/config';
import vue from '@astrojs/vue';

/** 本機 API 位址，可用環境變數覆寫。 */
const apiTarget = process.env.API_URL ?? 'http://127.0.0.1:5080';

export default defineConfig({
  output: 'static',
  integrations: [vue()],
  server: { host: '127.0.0.1', port: 4321 },
  vite: {
    server: { proxy: { '/api': { target: apiTarget, changeOrigin: false } } },
  },
});

/** @file 註冊 React 並在本機開發時轉送同源 API 請求。 */
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

export default defineConfig({
  integrations: [react()],
  vite: { server: { proxy: { '/api': 'http://127.0.0.1:3001' } } },
});

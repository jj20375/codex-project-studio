/** @file Astro 與 Vue 單檔元件的型別宣告，讓 TypeScript 與 vue-tsc 認得 .vue 匯入；同時宣告前端會讀取的環境變數。 */
/// <reference types="astro/client" />

interface ImportMetaEnv {
  /** API 的位址（含通訊協定與主機，不含結尾斜線），例如 https://api.example.com；沒有設定時為同源，請求直接送給目前網站的 /api。 */
  readonly PUBLIC_API_BASE_URL?: string;
}

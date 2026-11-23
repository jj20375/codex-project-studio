# 專案慣例

下列是規則檢查無法表達的手寫慣例；命名、檔頭、分層與依賴邊界等可檢查的規範由 `.studio/conventions.json` 定義，交付前執行 `node .studio/studio.mjs check` 驗收。

- `apps/web` 放 Astro 頁面及 React 元件，`apps/api` 放 NestJS API。每個後端業務功能有自己的 `src/modules/<feature>/`，新增功能優先用 `node .studio/studio.mjs new` 產生骨架。
- HTTP 層負責路由與驗證，業務規則放 service，資料來源放 repository。
- 重複出現的介面要抽成元件：同一種結構第二次出現就評估，第三次出現必須抽成元件，不可複製貼上再修改。外觀差異用 props 或 variant 表達，設計值集中定義。跨頁共用的元件放 `apps/web/src/components/ui/`，單一頁面私有的就近存放。修改共用元件前先搜尋所有使用處並一併驗證。
- 介面、註解與開發文件用繁體中文，程式識別字用英文。匯出項目、契約欄位和元件狀態的註解說明用途或原因，不重複程式碼的描述。
- TypeScript 使用明確型別或 unknown；多個函式參數以具名物件傳入；外部資料在 API 邊界驗證。
- 新增功能後更新路由與模組註冊，執行 `npm run check`、`npm run build`、`npm test`。

# 開發規範

- `apps/web` 放 Astro 頁面及 React 元件，`apps/api` 放 NestJS API。每個後端業務功能有自己的 `src/modules/<feature>/`。
- HTTP 層負責路由與驗證，業務規則放 service，資料來源放 repository。Controller 只能透過 service 取得業務資料。
- 重複出現的介面要抽成元件：同一種結構第二次出現就評估，第三次出現必須抽成元件，不可複製貼上再修改。外觀差異用 props 或 variant 表達，設計值集中定義。跨頁共用的元件放 `apps/web/src/components/ui/`，單一頁面私有的就近存放。修改共用元件前先搜尋所有使用處並一併驗證。藍圖驗收的「重複 UI」檢查會列出相同結構出現三次以上的位置。
- 前端頁面用 PascalCase 命名 React 元件。後端、功能資料夾、測試檔名用 kebab-case，程式識別字用英文。
- 介面、註解與開發文件用繁體中文。TypeScript 檔案第一行放 `@file`，匯出項目、契約欄位和元件狀態的註解說明用途。
- TypeScript 開啟 strict，使用明確型別或 unknown，多個函式參數以具名物件傳入。外部資料在 API 邊界驗證。
- 新增功能後更新路由與模組註冊，執行 `npm run check`、`npm run build`、`npm test`。

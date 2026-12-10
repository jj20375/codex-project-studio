# 專案慣例

下列是規則檢查無法表達的手寫慣例；命名、檔頭與內容等可檢查的規範由 `.studio/conventions.json` 定義，交付前執行 `node .studio/studio.mjs check` 驗收（會一併執行前端型別檢查）。

## 專案結構

- 這是純前端專案：Astro 靜態網站搭配 Vue 3 元件，資料一律來自另一個後端專案（例如 aspnet-api 範本）提供的 API。後端的契約、權限與資料範圍是唯一依據，前端不自行判斷業務規則。
- `apps/web/src/components/`：Vue 元件與前端工具；`ui/` 放跨頁共用元件，`admin/` 放管理頁，選配能力（例如 `tenants/`、`departments/`）各自一個資料夾。
- `apps/web/src/pages/`：Astro 頁面，只負責載入元件；管理頁在 `pages/admin/`。
- 呼叫後端一律經由 `apiClient.ts`；API 位址由 `PUBLIC_API_BASE_URL` 決定（不填為同源 `/api`，開發時由 Vite proxy 轉送到 `.env` 的 `API_URL`），元件與 `*Api.ts` 不自己組網址。

## 登入與權限

- 員工以電子郵件與密碼登入：**access token** 只放記憶體（`sessionStore.ts`），以 `Authorization: Bearer` 送出，不存 localStorage、sessionStorage 或 Cookie；**refresh token** 在後端設定的 HttpOnly Cookie，前端程式碰不到。頁面重新整理後先呼叫 `/api/auth/refresh` 還原登入，`apiClient.ts` 收到 401 會先換發一次再重試。
- 畫面依 `/api/auth/me` 回傳的 `permissions` 決定顯示哪些功能（`currentUser.ts` 的 `can`），但這只是畫面；真正的檢查一律在後端，不能因為畫面隱藏就省略後端權限。
- 權限代號一律使用後端權限目錄（`/api/permissions`）提供的代號，不在前端發明新代號；新增功能需要權限時，先在後端定義。
- 管理頁使用共用外框 `components/admin/AdminShell.vue`（登入檢查與管理選單）；選配能力在自己的資料夾放 `navEntry.ts` 即自動加入選單，不修改 `adminNav.ts`。
- 指派權限或資料範圍的選項以登入者自己的權限與範圍為上限（後端也會拒絕超出的請求）；錯誤訊息直接顯示後端提供的說明，不顯示技術細節。

## 前端

- 重複出現的介面要抽成元件：同一種結構第二次出現就評估，第三次出現必須抽成元件，不可複製貼上再修改。外觀差異用 props 或 variant 表達，設計值集中定義。跨頁共用的元件放 `apps/web/src/components/ui/`，單一頁面私有的就近存放。修改共用元件前先搜尋所有使用處並一併驗證。
- 呼叫 API 的函式集中在 `*Api.ts`，函式名稱以 `Api` 結尾；元件不直接組網址。
- 列表的搜尋、篩選、排序、分頁由後端處理，前端只送條件，不拿整批資料自己過濾；金額由後端計算，前端計算只作顯示。
- TypeScript 使用明確型別或 `unknown`；多個函式參數以具名物件傳入。
- Vue 單檔元件與 TS 的多行區塊註解（`/* … */`）內，不可出現 `*/` 或含 `*/` 的樣式（例如 glob、正規式），會提早閉合註解而建置失敗；一般註解用 `//`。

## 註解與文件

- 介面、註解、錯誤文案與開發文件用繁體中文，程式識別字用英文。
- API 函式、共用工具與重要型別使用 JSDoc，檔案第一行以 `@file` 說明職責；Vue 元件第一行以 `<!-- @file … -->` 說明。
- 內部實作只寫「為什麼」，不寫「做什麼」。
- 單一程式檔原則上不超過 1000 行。

## 安全與設定

- 前端不放任何秘密；`PUBLIC_` 開頭的環境變數會被打包進網頁，任何人都看得到。
- `.env` 不進版控，變更設定時同步更新 `.env.example`。

## 驗證

修改後執行 `npm run check`（studio 規範與前端型別檢查）與 `npm run build`。

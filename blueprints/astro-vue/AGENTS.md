# 專案慣例

本檔是這個專案唯一的規範來源；`CLAUDE.md` 只有一行 `@AGENTS.md` 指向這裡，不要在其他檔案另寫一份規範。下列是規則檢查無法表達的手寫慣例；命名、檔頭、內容、區塊註解與檔案行數等可檢查的規範由 `.studio/conventions.json` 定義，交付前執行 `node .studio/studio.mjs check` 驗收（會一併執行前端型別檢查）。

## 專案結構

- 這是純前端專案：Astro 靜態網站搭配 Vue 3 元件，資料一律來自另一個後端專案（例如 aspnet-api 範本）提供的 API。後端的契約、權限與資料範圍是唯一依據，前端不自行判斷業務規則。
- 每個可獨立執行的程式放 `apps/<應用>/`；之後加入的服務也放在 `apps/` 底下，例如媒體服務一律叫 `apps/media-server`。同一套程式服務多個站台時，站台各自的設定與頁面放 `sites/<站台>/`。
- 前端的資料夾排法見下方「前端」；管理頁在 `pages/admin/`。
- 呼叫後端一律經由 `shared/api/apiClient.ts`；API 位址由 `PUBLIC_API_BASE_URL` 決定（不填為同源 `/api`，開發時由 Vite proxy 轉送到 `.env.development-web.local` 的 `API_URL`），元件與 `*Api.ts` 不自己組網址。
- 後端的錯誤回應帶固定的 `errorCode`（「資源.原因」，例如 `user.not_found`），列表 API 以 `keyword`、`page`、`pageSize`、`sort`、`desc` 查詢並回傳 `{ total, page, pageSize, items }`；前端依這兩個約定處理錯誤與列表。

## 登入與權限

- 員工以電子郵件與密碼登入：**access token** 只放記憶體（`sessionStore.ts`），以 `Authorization: Bearer` 送出，不存 localStorage、sessionStorage 或 Cookie；**refresh token** 在後端設定的 HttpOnly Cookie，前端程式碰不到。頁面重新整理後先呼叫 `/api/auth/refresh` 還原登入，`apiClient.ts` 收到 401 會先換發一次再重試。
- 畫面依 `/api/auth/me` 回傳的 `permissions` 決定顯示哪些功能（`currentUser.ts` 的 `can`），但這只是畫面；真正的檢查一律在後端，不能因為畫面隱藏就省略後端權限。
- 權限代號一律使用後端權限目錄（`/api/permissions`）提供的代號，不在前端發明新代號；新增功能需要權限時，先在後端定義。
- 管理頁使用共用外框 `app/components/AdminShell.vue`（登入檢查與管理選單）；選配能力在自己的 `pages/admin/<功能>/_components/` 放 `navEntry.ts` 即自動加入選單，不修改 `app/adminNav.ts`。
- 指派權限或資料範圍的選項以登入者自己的權限與範圍為上限（後端也會拒絕超出的請求）；錯誤訊息直接顯示後端提供的說明，不顯示技術細節。

## 前端

- 資料夾排法（`apps/web/src/`）：
  - `pages/<功能>/`：頁面路由（`index.astro`），頁面私有的元件與工具放同一層的 `_components/`（底線開頭的資料夾不會變成路由）。例如帳號管理在 `pages/admin/users/index.astro` 與 `pages/admin/users/_components/UsersPage.vue`。
  - `app/`：全站共用的外框與元件：`app/components/`（`AdminShell`、`BaseCard`、`DataTable`、`FormField` 等）、`app/layouts/`、`app/adminNav.ts`。
  - `shared/`：不含畫面的共用程式：`shared/api/`（`apiClient.ts` 與各 `*Api.ts`）、`shared/types/`、`shared/table/`（表格與列表條件）、`shared/session/`。
  - 跨資料夾的 import 用 `@/`（對應 `src/`），同資料夾用 `./`。
- 資料列表一律使用 `app/components/DataTable.vue`（TanStack Table）：欄位以 `shared/table/dataTable.ts` 的 `dataColumns<T>()` 定義，條件用 `ListQuery`，排序或換頁時表格送出 `change`，頁面帶著新條件重新呼叫 API。頁面不可使用 `a-table` 或手寫 `<table>`（規範檢查會擋下）；需要新的表格功能時擴充 `DataTable`。
- 重複出現的介面要抽成元件：同一種結構第二次出現就評估，第三次出現必須抽成元件，不可複製貼上再修改。外觀差異用 props 或 variant 表達，設計值集中定義。跨頁共用的元件放 `app/components/`，單一頁面私有的放該頁的 `_components/`。修改共用元件前先搜尋所有使用處並一併驗證。新元件可用 `node .studio/studio.mjs new ui-component <名稱> --dir pages/<頁面>/_components`（共用時 `--dir app/components`）產生。
- 呼叫 API 的函式集中在 `shared/api/*Api.ts`，函式名稱以 `Api` 結尾；元件不直接組網址。API 失敗時拋出的 `ApiError` 帶有 `status` 與 `errorCode`，畫面依 `errorCode` 判斷要顯示什麼或導向哪裡。
- 列表的搜尋、篩選、排序、分頁由後端處理，前端只送條件，不拿整批資料自己過濾；金額由後端計算，前端計算只作顯示。
- TypeScript 使用明確型別或 `unknown`；多個函式參數以具名物件傳入。
- Vue 單檔元件與 TS 的多行區塊註解（`/* … */`）內，不可出現 `*/` 或含 `*/` 的樣式（例如 glob、正規式），會提早閉合註解而建置失敗；一般註解用 `//`。studio check 會檢查這一點。

## 註解與文件

- 介面、註解、錯誤文案與開發文件用繁體中文，程式識別字用英文。
- API 函式、共用工具與重要型別使用 JSDoc，檔案第一行以 `@file` 說明職責；Vue 元件第一行以 `<!-- @file … -->` 說明。
- 內部實作只寫「為什麼」，不寫「做什麼」。
- 單一程式檔原則上不超過 1000 行；超過時 studio check 會提出警告（不擋提交），請依職責拆檔。

## 安全與設定

- 前端不放任何秘密；`PUBLIC_` 開頭的環境變數會被打包進網頁，任何人都看得到。
- 環境變數檔：本機開發用 `.env.<模式>-<應用>.local`（本專案為 `.env.development-web.local`），部署建置用 `deploy/.env.<環境>`（例如 `deploy/.env.production`）。這些檔案都不進版控；每個檔案都附同名加 `.example` 的範本並隨設定一起更新。

## 部署

- 部署機制在 `deploy/`，操作步驟見 `deploy/DEPLOY-FLOW.md`：`./deploy/deploy.sh --environment=<development|demo|production>`（Windows 用同名的 `.ps1`）。環境差異只放 `deploy/.env.<環境>`，專案差異放 `deploy/deploy.conf`。
- 腳本（`deploy`、`dc`、`compose-lib`、`backup`、`restore`、`ensure-shared-db`、`repair-after-wakeup` 的 `.sh` 與 `.ps1`）是藍圖固定檔，不可修改，有問題回報到藍圖；`.sh` 與 `.ps1` 必須成對，範本裡的密碼與金鑰只能留空或 `change-me…`，studio check 會檢查。
- 對外路徑前綴 `OUTER_BASE_PATH` 在建置前端映像時寫入，改了前綴必須重新建置；站內連結一律經 `shared/routing/appPath.ts` 的 `appPath()` 組出，不可寫死 `href="/…"`。

## 驗證

修改後執行 `npm run check`（studio 規範與前端型別檢查）與 `npm run build`。

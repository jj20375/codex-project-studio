# 專案慣例

本檔是這個專案唯一的規範來源；`CLAUDE.md` 只有一行 `@AGENTS.md` 指向這裡，不要在其他檔案另寫一份規範。下列是規則檢查無法表達的手寫慣例；命名、檔頭、分層、依賴邊界、區塊註解與檔案行數等可檢查的規範由 `.studio/conventions.json` 定義，交付前執行 `node .studio/studio.mjs check` 驗收。

## 專案結構

- 每個可獨立執行的程式放 `apps/<應用>/`：`apps/web` 放 Astro 頁面及 React 元件，`apps/api` 放 NestJS API；之後加入的服務也放在 `apps/` 底下，例如媒體服務一律叫 `apps/media-server`。同一套程式服務多個站台時，站台各自的設定與頁面放 `sites/<站台>/`。
- 每個後端業務功能有自己的 `apps/api/src/modules/<功能>/`，新增功能優先用 `node .studio/studio.mjs new api-module <功能代號>` 產生骨架（功能代號用複數英文，例如 `order-items`，路由與表名預設由它而來）。跨模組的共用程式（錯誤格式、列表條件）放 `apps/api/src/common/`。

## 後端

- HTTP 層負責路由與驗證，業務規則放 service，資料來源放 repository。
- 路由一律 `api/<資源複數>`，kebab-case、不加版本號（`main.ts` 已設定 `api` 前綴，Controller 只寫 `<資源複數>`）。
- 錯誤一律回 ProblemDetails 並帶固定的 `errorCode`，格式為「資源.原因」的 snake_case（例如 `quote.not_found`）：業務錯誤拋出 `new ApiProblem({ status, errorCode, title })`（`common/api-problem.ts`），框架錯誤由 `ProblemDetailsFilter` 依狀態碼補上 `request.invalid`、`resource.not_found` 等通用代號。代號一經使用就不改名；錯誤說明用繁中、使用者看得懂，不洩漏路徑、憑證或 SQL。
- 會持續成長的資料列表以 `parseListQuery`（`common/list-query.ts`）驗證網址參數：`keyword`、`page`（從 1 起算）、`pageSize`（預設 20、上限 200）、`sort`（欄位代號，snake_case，只接受登記過的欄位）、`desc`；回傳 `PagedResult<T>`，即 `{ total, page, pageSize, items }`。搜尋、排序與分頁由後端在資料來源處理，前端只送條件。
- 接上資料庫時：表名 snake_case 複數、欄位 snake_case；主鍵 bigint 自動遞增，需要不可猜的編號時另加 `uuid` 欄位；時間存 UTC 的 `DATETIME(6)`；每張表都有 `created_at`、`updated_at`，業務表另加 `created_by`、`updated_by`；軟刪除只用 `deleted_at`（與 `deleted_by`），不用 `is_deleted`；每張表與每個欄位都有繁中 `COMMENT`（studio check 會掃描 `.sql` 檔）。預設資料庫為 MariaDB。
- 外部資料在 API 邊界驗證；多個函式參數以具名物件傳入。

## 前端

- 資料夾排法（`apps/web/src/`）：
  - `pages/<功能>/`：頁面路由，頁面私有的元件與工具放同一層的 `_components/`（底線開頭的資料夾不會變成路由），首頁的放 `pages/_components/`。
  - `app/components/`：跨頁共用的元件（`Card`、`DataTable` 等）；版面放 `app/layouts/`。
  - `shared/`：不含畫面的共用程式：`shared/api/`（`apiClient.ts` 與各 `*Api.ts`）、`shared/table/`（表格與列表條件）、`shared/types/`。
  - 跨資料夾的 import 用 `@/`（對應 `src/`），同資料夾用 `./`。
- 資料列表一律使用 `app/components/DataTable.tsx`（TanStack Table）：欄位以 `shared/table/dataTable.ts` 的 `dataColumns<T>()` 定義，條件用 `ListQuery`，排序或換頁時表格呼叫 `onChange`，頁面帶著新條件重新呼叫 API。頁面不可手寫 `<table>`（規範檢查會擋下）；需要新的表格功能時擴充 `DataTable`。
- 重複出現的介面要抽成元件：同一種結構第二次出現就評估，第三次出現必須抽成元件，不可複製貼上再修改。外觀差異用 props 或 variant 表達，設計值集中定義。跨頁共用的元件放 `app/components/`，單一頁面私有的放該頁的 `_components/`。修改共用元件前先搜尋所有使用處並一併驗證。新元件可用 `node .studio/studio.mjs new ui-component <名稱> --dir pages/<頁面>/_components`（共用時 `--dir app/components`）產生。
- 呼叫 API 的函式集中在 `shared/api/*Api.ts`，經由 `apiClient.ts`；失敗時拋出的 `ApiError` 帶有 `status` 與 `errorCode`，畫面依 `errorCode` 判斷，不比對訊息文字。
- TypeScript 使用明確型別或 unknown。
- TS／TSX 的多行區塊註解（`/* … */`）內，不可出現 `*/` 或含 `*/` 的樣式（例如 glob、正規式），會提早閉合註解；一般註解用 `//`。studio check 會檢查這一點。

## 註解、文件與設定

- 介面、註解與開發文件用繁體中文，程式識別字用英文。匯出項目、契約欄位和元件狀態的註解說明用途或原因，不重複程式碼的描述。
- 單一程式檔原則上不超過 1000 行；超過時 studio check 會提出警告（不擋提交），請依職責拆檔。
- 環境變數檔：本機開發用 `.env.<模式>-<應用>.local`（例如 `.env.development-api.local`），部署用 `deploy/.env.<環境>`（例如 `deploy/.env.production`）。這些檔案都不進版控；每個檔案都附同名加 `.example` 的範本。秘密只放環境變數檔。

## 部署

- 部署機制在 `deploy/`，操作步驟見 `deploy/DEPLOY-FLOW.md`。環境差異只放 `deploy/.env.<環境>`，專案差異放 `deploy/deploy.conf`；這個範本沒有資料庫（`DB_ENGINE=none`），加上資料庫時一併補上 migration 指令與備份設定。
- 腳本（`deploy`、`dc`、`compose-lib`、`backup`、`restore`、`ensure-shared-db`、`repair-after-wakeup` 的 `.sh` 與 `.ps1`）是藍圖固定檔，不可修改，有問題回報到藍圖；`.sh` 與 `.ps1` 必須成對，範本裡的密碼與金鑰只能留空或 `change-me…`，studio check 會檢查。
- API 在容器內以 `HOST=0.0.0.0` 監聽，只有同一個 compose 網路的 web（nginx）連得到；前端目前以網域根目錄建置，要掛在子路徑時需先支援 Astro 的 `base`。

## 驗證

新增功能後更新路由與模組註冊，執行 `npm run check`、`npm run build`、`npm test`。

# {{projectName}}

此骨架示範 React 元件、前端 API 封裝、共用資料表格（TanStack Table）、NestJS Controller、Service 和 Repository，以及統一的錯誤格式（ProblemDetails + `errorCode`）與列表查詢條件（`ListQuery`）。範例 Repository 回傳服務狀態。團隊可依需求另行接上資料庫。

使用 Node.js 24.15 以上，執行 `npm ci`。在兩個終端分別執行 `npm run dev:api` 與 `npm run dev:web`，開啟 Astro 顯示的網址。前端開發伺服器會轉送 `/api` 到本機 3001 埠。

交付前執行 `npm run check`、`npm run build` 與 `npm test`。部署用 `./deploy/deploy.sh --environment=<development|demo|production>`（Windows 用同名的 `.ps1`）：建置 api 與 web 兩個映像，web（nginx）提供前端並把同源的 `/api` 轉給 api。各環境設定在 `deploy/.env.<環境>`，不進版控；離線交付、回退與排錯見 `deploy/DEPLOY-FLOW.md`。

## 常用指令

- `node .studio/studio.mjs new api-module <功能代號>`：產生後端模組（列表、單筆查詢與錯誤代號的寫法）並註冊到 `AppModule`。
- `node .studio/studio.mjs new ui-component <元件代號> --dir pages/<頁面>/_components`：在頁面的 `_components/` 產生 React 元件；跨頁共用時改用 `--dir app/components`。

## 統一規範重點

- 資料夾：頁面在 `pages/<功能>/`、頁面私有元件在 `_components/`、共用元件在 `app/components/`、API 與表格設定在 `shared/`；後端功能在 `apps/api/src/modules/<功能>/`。
- API：路由 `api/<資源複數>`；錯誤回應都帶 `errorCode`（例如 `quote.not_found`）；列表以 `keyword`、`page`、`pageSize`（預設 20、上限 200）、`sort`、`desc` 查詢，回傳 `{ total, page, pageSize, items }`。
- 資料列表一律用 `app/components/DataTable.tsx`。
- 完整規範見 `AGENTS.md`。

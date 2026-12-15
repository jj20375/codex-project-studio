# {{projectName}}

Astro + Vue 3 前端，呼叫另一個後端專案（例如 aspnet-api 範本）提供的 token 登入 API。附員工登入、帳號、角色權限（權限矩陣、個人加權／禁止與有效權限預覽）與稽核紀錄管理畫面；勾選「多公司／多組織」或「部門樹」能力時另附租戶與部門管理頁。

## 需要的工具

- Node.js 24.15 以上
- 一個執行中的後端 API（本機開發預設 http://127.0.0.1:5080）

## 開始

1. 複製 `.env.development-web.local.example` 為 `.env.development-web.local`（不進版控），把 `API_URL` 設成後端位址。
2. 執行 `npm ci` 安裝依賴。
3. 執行 `npm run dev`，開啟 Astro 顯示的網址，從右上角「員工登入」登入。開發伺服器會把 `/api` 轉送到 `API_URL`，瀏覽器看到的是同源路徑。
4. 登入後由「管理」進入管理頁；看得到哪些功能取決於後端回傳的權限。

## 部署

```bash
./deploy/deploy.sh --environment=development   # 建置映像並啟動 web（nginx），/api 轉給 deploy/.env.development 的 API_UPSTREAM
```

- 映像以 nginx 提供靜態檔並把同源的 `/api` 轉給後端專案（`API_UPSTREAM`）；三個環境的設定在 `deploy/.env.<環境>`，不進版控。離線交付、子路徑（IIS）與排錯見 `deploy/DEPLOY-FLOW.md`。
- 也可以只用 `npm run build` 產生靜態網站（`apps/web/dist`），放在任何靜態網站主機。
- 同網域部署：由反向代理把 `/api` 轉給後端，`PUBLIC_API_BASE_URL` 不填。
- 不同子網域部署：建置時設定 `PUBLIC_API_BASE_URL=https://api.example.com`（部署用的設定放 `deploy/.env.<環境>`，不進版控），並在後端的 `Auth__AllowedOrigins` 列出前端來源。前端與 API 須在同一個網域（可不同子網域），refresh token 的 Cookie 才送得出去；一律使用 https。

## 常用指令

- `npm run check`：規範檢查與前端型別檢查（astro check + vue-tsc）。
- `npm run build`：建置靜態網站。
- `node .studio/studio.mjs new ui-component <元件代號> --dir pages/<頁面>/_components`：在頁面的 `_components/` 產生 Vue 元件；跨頁共用時改用 `--dir app/components`。

## 統一規範重點

- 資料夾：頁面在 `pages/<功能>/`、頁面私有元件在 `_components/`、共用元件在 `app/components/`、API 與型別在 `shared/`。
- 資料列表一律用 `app/components/DataTable.vue`（TanStack Table），以 `keyword`、`page`、`pageSize`（預設 20、上限 200）、`sort`、`desc` 向後端查詢；頁面不手寫 `<table>`。
- API 錯誤以 `errorCode`（例如 `user.not_found`）判斷，不比對訊息文字。
- 完整規範見 `AGENTS.md`。

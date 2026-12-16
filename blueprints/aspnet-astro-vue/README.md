# {{projectName}}

ASP.NET Core 10 Web API（EF Core；資料庫為建案時選的 MariaDB、PostgreSQL 或 SQL Server，見 `deploy/modules/db-*.conf`）搭配 Astro + Vue 3 前端。骨架附員工登入與權限（access + refresh token 登入、可在畫面上管理的角色權限、個人加權／禁止、資料範圍、稽核紀錄、登入鎖定與限流），以及一個狀態模組，示範 Controller、Service、Repository 分層、Vue 元件與前端 API 封裝。

## 需要的工具

- .NET SDK 10
- Node.js 24.15 以上
- 建案時選的資料庫：MariaDB 11、PostgreSQL 16 或 SQL Server 2022（可用 `npm run db:up` 以 `compose.<資料庫>.yaml` 在本機啟動，或使用既有的資料庫；SQL Server 只有 linux/amd64 映像，Apple Silicon 由 Docker Desktop 模擬）

## 開始

1. 複製 `.env.development-api.local.example` 為 `.env.development-api.local`，填入資料庫的主機與帳號密碼（`Database__Host` 等，API 依資料庫種類組成連線字串），並產生新的 `Auth__AccessTokenKey`（範例值不能使用，API 會拒絕啟動）。前端需要指定 API 位址時，同樣複製 `.env.development-web.local.example` 為 `.env.development-web.local`。這些檔案不進版控。
2. 執行 `npm ci` 安裝前端依賴。
3. 需要本機資料庫時執行 `npm run db:up`。
4. 第一次執行時建立資料表：`npm run migrations:add -- InitialCreate`，再執行 `npm run migrations:apply`。
5. 建立第一個管理員：`npm run users:create-admin -- admin@example.com 系統管理員`，依提示輸入兩次密碼（至少 12 字，不會顯示在畫面上）。
6. 在兩個終端分別執行 `npm run dev:api`（http://127.0.0.1:5080）與 `npm run dev:web`，開啟 Astro 顯示的網址，從右上角「員工登入」登入。前端開發伺服器會把 `/api` 轉送到本機 API。

## 登入與權限

- 所有 API 預設要求登入，公開端點須標記 `[AllowAnonymous]`（例如 `/api/status`）。
- 權限目錄在程式碼：`Infrastructure/Auth/Permissions.cs` 定義帳號、角色與稽核的權限，各模組以 `IPermissionGroup` 宣告自己的權限，啟動時自動收集並註冊成同名政策。角色擁有哪些權限存在資料庫，由管理員在「管理 → 角色權限」設定；內建「系統管理員」（固定擁有全部權限，不能修改或刪除）與「一般員工」。
- 新增權限的步驟：在模組的 `IPermissionGroup` 加一筆定義 → Controller 標記 `[Authorize(Policy = 權限代號)]` → 到角色權限頁勾給需要的角色。
- 有效權限 =（角色權限 ∪ 個人加權）− 個人禁止；個人授權可設到期時間。每個請求都向資料庫重新計算，改角色權限立即生效。管理員只能給出自己擁有的權限與不超過自己的資料範圍，也不能調整自己的授權。
- 資料範圍（只有自己、所屬部門、部門與下層、全公司）由 `IAccessScopeResolver` 計算，業務查詢以 `ScopedRecords.VisibleTo` 套用；沒有部門樹能力時，部門範圍退回只有自己。
- 帳號、角色、授權與租戶的異動都寫入稽核紀錄（與異動在同一個交易），在「管理 → 稽核紀錄」查詢。
- 勾選「多公司／多組織」能力時，資料表依標準加上 `tenant_id` 並自動過濾，`users:create-admin` 建立的是只能管理租戶的平台管理員，由他在「管理 → 租戶」建立各公司與第一位管理員。勾選「部門樹」能力時，可在「管理 → 部門」建立部門並指派帳號。勾選「受控附件」能力時，多一個檔案服務（`apps/media-server`）與「管理 → 檔案庫」，本機開發另開一個終端機執行 `npm run dev --prefix apps/media-server`（設定見該資料夾的 README）。勾選「站內通知」時登入列多一個通知鈴鐺，有權限的人可在「管理 → 發送通知」發公告；再勾選「即時推送」時新通知會立即出現（SignalR，經 `/api/hubs/app`）。勾選「公開網站」時，網站首頁變成不需登入的對外網站（首頁、最新消息、關於我們，含 sitemap.xml 與 robots.txt），登入後進入 `/admin`，最新消息在「管理 → 最新消息」維護。
- 登入 API：`POST /api/auth/login`（回傳 access token，refresh token 寫進 HttpOnly Cookie）、`POST /api/auth/refresh`（換發並輪替）、`POST /api/auth/logout`、`GET /api/auth/me`；管理 API 有 `/api/users`、`/api/roles`、`/api/permissions`、`/api/users/{id}/access`、`/api/audit-logs`，前端管理頁在 `/admin`。換發與登出必須帶 `X-Requested-With` 標頭。
- **access token**（JWT，預設 15 分鐘）只放前端記憶體，以 `Authorization: Bearer` 送出；**refresh token**（預設 14 天，每次換發輪替）只放 HttpOnly、SameSite=Strict、`Path=/api/auth` 的 Cookie，資料庫只存雜湊。舊 token 被重複使用視為盜用，整次登入撤銷。頁面重新整理後前端先呼叫 `/api/auth/refresh` 還原登入。
- 每次請求都向資料庫確認帳號仍啟用、授權版本（`AuthVersion`）相同、這次登入沒有被撤銷，所以停用帳號、登出與改權限立即生效，不必等 token 到期。
- 連續登入失敗 5 次鎖定 15 分鐘；同一 IP 每分鐘最多 10 次登入請求。部署在反向代理後面時，`deploy/` 的設定已開啟 ForwardedHeaders，只信任 web 容器轉來的 `X-Forwarded-For`。
- 部署建議使用 https（refresh token 的 Cookie 在非本機主機預設是 Secure；只能用 http 存取的內網 demo 以 `REFRESH_COOKIE_SECURE=false` 關閉）。前端與 API 在不同子網域時，設定 `Auth__AllowedOrigins__0` 與前端的 `PUBLIC_API_BASE_URL`；換掉 `Auth__AccessTokenKey` 會讓已發出的 access token 失效，前端會自動用 refresh token 換發。

## 常用指令

- `npm run check`：規範檢查，並執行 dotnet build、dotnet test、dotnet format 與前端型別檢查。
- `npm run build`、`npm test`：建置全部與執行後端測試。
- `node .studio/studio.mjs new api-module <功能代號>`：產生新的後端模組（Controller、Service、契約、Entity、Repository、測試），並註冊到 DI 與 `AppDbContext`。
- `node .studio/studio.mjs new ui-component <元件代號> --dir pages/<頁面>/_components`：在頁面的 `_components/` 產生 Vue 元件；跨頁共用時改用 `--dir app/components`。
- `npm run migrations:add -- <名稱>`、`npm run migrations:apply`：產生與套用 EF Core migration（會先載入 `.env.development-api.local`）。
- `npm run users:create-admin -- <電子郵件> [顯示名稱]`：建立管理員帳號。

## 統一規範重點

- 資料庫：表名 snake_case 複數、欄位由 EF Core 轉成 snake_case；主鍵 bigint 自動遞增；時間為 UTC 的 `DATETIME(6)`；每張表都有 `created_at`、`updated_at`，業務表另有 `created_by`、`updated_by`，由資料層自動寫入；軟刪除只用 `deleted_at`／`deleted_by`；表與欄位都有繁中註解，studio check 會檢查 migration。
- API：路由 `api/<資源複數>`；錯誤回應都帶 `errorCode`（例如 `user.not_found`）；列表以 `keyword`、`page`、`pageSize`（預設 20、上限 200）、`sort`、`desc` 查詢，回傳 `{ total, page, pageSize, items }`。
- 前端：頁面在 `pages/<功能>/`、頁面私有元件在 `_components/`、共用元件在 `app/components/`、API 與型別在 `shared/`；資料列表一律用 `DataTable`。
- 完整規範見 `AGENTS.md`。

## 部署

```bash
./deploy/deploy.sh --environment=development --bootstrap   # 第一次：建立資料庫、套用 migration、建立管理員
./deploy/deploy.sh --environment=development               # 之後的更新；有新的 migration 時加 --migrate
./deploy/backup.sh                                         # 備份資料庫到 backups/
```

- 三個環境 development、demo、production 的設定分別在 `deploy/.env.<環境>`（第一次執行會從 `.example` 範本建立並產生隨機密碼），不進版控。
- 映像在 web 容器（nginx）提供前端並把同源的 `/api` 轉給 API；資料庫使用主機上的共用資料庫（種類見 `deploy/modules/db-*.conf`），主機上還沒有時加 `--start-shared-db`。
- 離線交付、掛在子路徑（IIS）、回退、還原與排錯，見 `deploy/DEPLOY-FLOW.md`。

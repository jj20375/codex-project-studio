# {{projectName}}

ASP.NET Core 10 Web API（EF Core + MariaDB）搭配 Astro + Vue 3 前端。骨架附員工登入與權限（access + refresh token 登入、角色對應權限政策、登入鎖定與限流），以及一個狀態模組，示範 Controller、Service、Repository 分層、Vue 元件與前端 API 封裝。

## 需要的工具

- .NET SDK 10
- Node.js 24.15 以上
- MariaDB 11（可用 `compose.yaml` 在本機啟動，或使用既有的資料庫）

## 開始

1. 複製 `.env.example` 為 `.env`，填入資料庫帳號密碼與連線字串，並產生新的 `Auth__AccessTokenKey`（範例值不能使用，API 會拒絕啟動）。
2. 執行 `npm ci` 安裝前端依賴。
3. 需要本機資料庫時執行 `npm run db:up`。
4. 第一次執行時建立資料表：`npm run migrations:add -- InitialCreate`，再執行 `npm run migrations:apply`。
5. 建立第一個管理員：`npm run users:create-admin -- admin@example.com 系統管理員`，依提示輸入兩次密碼（至少 12 字，不會顯示在畫面上）。
6. 在兩個終端分別執行 `npm run dev:api`（http://127.0.0.1:5080）與 `npm run dev:web`，開啟 Astro 顯示的網址，從右上角「員工登入」登入。前端開發伺服器會把 `/api` 轉送到本機 API。

## 登入與權限

- 所有 API 預設要求登入，公開端點須標記 `[AllowAnonymous]`（例如 `/api/status`）。
- 角色與權限在 `apps/api/Api/Infrastructure/Auth/`：`Permissions.cs` 定義權限並註冊成同名政策，`AppRoles.cs` 設定各角色擁有的權限。內建 `admin`（全部權限）與 `staff`（預設無管理權限）。
- 新增權限的步驟：在 `Permissions` 加常數並放進 `Permissions.All` → 在 `AppRoles.PermissionsByRole` 指定哪些角色擁有 → Controller 標記 `[Authorize(Policy = Permissions.新權限)]`。
- 登入 API：`POST /api/auth/login`（回傳 access token，refresh token 寫進 HttpOnly Cookie）、`POST /api/auth/refresh`（換發並輪替）、`POST /api/auth/logout`、`GET /api/auth/me`；擁有 `user.read`、`user.create`、`user.update` 權限的角色可分別用 `GET /api/users`、`POST /api/users` 與 `PUT /api/users/{id}/active` 查看、新增與啟用停用帳號。換發與登出必須帶 `X-Requested-With` 標頭。
- **access token**（JWT，預設 15 分鐘）只放前端記憶體，以 `Authorization: Bearer` 送出；**refresh token**（預設 14 天，每次換發輪替）只放 HttpOnly、SameSite=Strict、`Path=/api/auth` 的 Cookie，資料庫只存雜湊。舊 token 被重複使用視為盜用，整次登入撤銷。頁面重新整理後前端先呼叫 `/api/auth/refresh` 還原登入。
- 每次請求都向資料庫確認帳號仍啟用、授權版本（`AuthVersion`）相同、這次登入沒有被撤銷，所以停用帳號、登出與改權限立即生效，不必等 token 到期。
- 連續登入失敗 5 次鎖定 15 分鐘；同一 IP 每分鐘最多 10 次登入請求。部署在反向代理後面時，需設定 ForwardedHeaders 才能取得真實 IP。
- 部署必須使用 https（refresh token 的 Cookie 在非本機主機一定是 Secure）。前端與 API 在不同子網域時，設定 `Auth__AllowedOrigins__0` 與前端的 `PUBLIC_API_BASE_URL`；換掉 `Auth__AccessTokenKey` 會讓已發出的 access token 失效，前端會自動用 refresh token 換發。

## 常用指令

- `npm run check`：規範檢查，並執行 dotnet build、dotnet test、dotnet format 與前端型別檢查。
- `npm run build`、`npm test`：建置全部與執行後端測試。
- `node .studio/studio.mjs new api-module <功能代號>`：產生新的後端模組（Controller、Service、契約、Entity、Repository、測試），並註冊到 DI 與 `AppDbContext`。
- `node .studio/studio.mjs new ui-component <元件代號>`：產生 Vue 元件。
- `npm run migrations:add -- <名稱>`、`npm run migrations:apply`：產生與套用 EF Core migration（會先載入 `.env`）。
- `npm run users:create-admin -- <電子郵件> [顯示名稱]`：建立管理員帳號。

部署時在反向代理提供同源的 `/api` 路由，API 以 `ASPNETCORE_URLS` 指定監聽位址，連線字串以環境變數 `ConnectionStrings__Default` 提供。

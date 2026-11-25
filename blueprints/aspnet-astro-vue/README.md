# {{projectName}}

ASP.NET Core 10 Web API（EF Core + MariaDB）搭配 Astro + Vue 3 前端。骨架附一個狀態模組，示範 Controller、Service、Repository 分層、Vue 元件與前端 API 封裝。

## 需要的工具

- .NET SDK 10
- Node.js 24.15 以上
- MariaDB 11（可用 `compose.yaml` 在本機啟動，或使用既有的資料庫）

## 開始

1. 複製 `.env.example` 為 `.env`，填入資料庫帳號密碼與連線字串。
2. 執行 `npm ci` 安裝前端依賴。
3. 需要本機資料庫時執行 `npm run db:up`。
4. 在兩個終端分別執行 `npm run dev:api`（http://127.0.0.1:5080）與 `npm run dev:web`，開啟 Astro 顯示的網址。前端開發伺服器會把 `/api` 轉送到本機 API。

## 常用指令

- `npm run check`：規範檢查，並執行 dotnet build、dotnet test、dotnet format 與前端型別檢查。
- `npm run build`、`npm test`：建置全部與執行後端測試。
- `node .studio/studio.mjs new api-module <功能代號>`：產生新的後端模組（Controller、Service、契約、Entity、Repository、測試），並註冊到 DI 與 `AppDbContext`。
- `node .studio/studio.mjs new ui-component <元件代號>`：產生 Vue 元件。
- `npm run migrations:add -- <名稱>`、`npm run migrations:apply`：產生與套用 EF Core migration（會先載入 `.env`）。

部署時在反向代理提供同源的 `/api` 路由，API 以 `ASPNETCORE_URLS` 指定監聽位址，連線字串以環境變數 `ConnectionStrings__Default` 提供。

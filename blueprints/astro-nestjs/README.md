# {{projectName}}

此骨架示範 React 元件、前端 API 封裝、NestJS Controller、Service 和 Repository。範例 Repository 回傳服務狀態。團隊可依需求另行接上資料庫。

使用 Node.js 24.15 以上，執行 `npm ci`。在兩個終端分別執行 `npm run dev:api` 與 `npm run dev:web`，開啟 Astro 顯示的網址。前端開發伺服器會轉送 `/api` 到本機 3001 埠。

交付前執行 `npm run check`、`npm run build` 與 `npm test`。部署時在反向代理提供同源的 `/api` 路由。

# 專案慣例

下列是規則檢查無法表達的手寫慣例；命名、檔頭、分層與依賴邊界等可檢查的規範由 `.studio/conventions.json` 定義，交付前執行 `node .studio/studio.mjs check` 驗收（會一併執行 dotnet build、dotnet test、dotnet format 與前端型別檢查）。

## 專案結構

- `apps/api/Api/`：ASP.NET Core 10 Web API，EF Core 搭配 MariaDB（Pomelo）。每個業務功能有自己的 `Modules/<功能>/`，新增功能優先用 `node .studio/studio.mjs new api-module <功能代號>` 產生骨架。
- `apps/api/Api.Tests/`：xUnit 測試，目錄結構對應 `Modules/`。
- `apps/web/`：Astro 靜態網站搭配 Vue 3 元件；呼叫後端一律走同源 `/api`，開發時由 Vite proxy 轉送。
- `Infrastructure/`：跨模組的基礎設施（DI 註冊、資料庫）。業務規則不放這裡。

## 後端分層

- Controller 只處理路由、輸入驗證與回應格式；業務規則放 Service；資料存取放模組的 `Data/`（Repository 介面與實作、Entity）。
- Service 透過 Repository 介面取得資料，不直接使用 `DbContext` 或 EF Core，也不回傳 `IActionResult`；這樣 Service 可以用假資料測試。
- 對外只回傳契約（`*Contracts.cs` 的 record），不把 Entity 直接序列化給前端。
- 外部輸入在 API 邊界驗證（DataAnnotations 或明確檢查），錯誤以 ProblemDetails 回應；錯誤訊息使用者看得懂，且不洩漏路徑、連線字串或 SQL。
- 業務查詢使用 EF Core/LINQ；原生 SQL 只限 migration 與維運腳本。資料表變更一律以 `npm run migrations:add -- <名稱>` 產生 migration，只新增、不改舊 migration。
- 資料表與欄位都要以 `HasComment` 寫上繁體中文業務說明。
- 列表的搜尋、篩選、排序、分頁一律由後端在資料庫查詢處理，前端只送條件，不拿整批資料自己過濾。
- 金額一律以 `decimal` 儲存並由後端計算，前端計算只作顯示。
- 非同步一律 `await`，並把 `CancellationToken` 往下傳；不可 `.Wait()` 或 `.GetAwaiter().GetResult()`。
- 時間使用注入的 `TimeProvider`，不直接呼叫 `DateTime.Now`，以便測試。

## 前端

- 重複出現的介面要抽成元件：同一種結構第二次出現就評估，第三次出現必須抽成元件，不可複製貼上再修改。外觀差異用 props 或 variant 表達，設計值集中定義。跨頁共用的元件放 `apps/web/src/components/ui/`，單一頁面私有的就近存放。修改共用元件前先搜尋所有使用處並一併驗證。
- 呼叫 API 的函式集中在 `*Api.ts`，函式名稱以 `Api` 結尾；元件不直接組網址。
- TypeScript 使用明確型別或 `unknown`；多個函式參數以具名物件傳入。
- Vue 單檔元件與 TS 的多行區塊註解（`/* … */`）內，不可出現 `*/` 或含 `*/` 的樣式（例如 glob、正規式），會提早閉合註解而建置失敗；一般註解用 `//`。

## 註解與文件

- 介面、註解、錯誤文案與開發文件用繁體中文，程式識別字用英文。
- 契約層要完整文件化：C# 的公開 Controller、Service、契約、Entity 與列舉使用 XML 文件註解（`/// <summary>`、`<param>`、`<returns>`），列舉常數逐一說明；前端的 API 函式、共用工具與重要型別使用 JSDoc，檔案第一行以 `@file` 說明職責。
- 內部實作只寫「為什麼」，不寫「做什麼」：只在隱藏限制、不明顯的業務決策、繞過問題的寫法或會讓人意外的行為時才寫註解。
- 單一程式檔原則上不超過 1000 行。

## 安全與設定

- 秘密（連線字串、金鑰）只放 `.env`，並同步更新 `.env.example`；`.env` 不進版控，也不寫進 `appsettings*.json`。
- `Directory.Build.props`、`.editorconfig`、`global.json` 是規範固定檔，修改需由負責人審查後重新執行 `studio lock`。

## 驗證

修改後執行 `npm run check`（studio 規範、dotnet build／test／format、前端型別檢查）與 `npm run build`。新增或修改業務規則時補上對應的 Service 測試。

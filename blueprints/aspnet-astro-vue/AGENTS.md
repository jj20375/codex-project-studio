# 專案慣例

本檔是這個專案唯一的規範來源；`CLAUDE.md` 只有一行 `@AGENTS.md` 指向這裡，不要在其他檔案另寫一份規範。下列是規則檢查無法表達的手寫慣例；命名、檔頭、分層、依賴邊界、資料庫註解、區塊註解與檔案行數等可檢查的規範由 `.studio/conventions.json` 定義，交付前執行 `node .studio/studio.mjs check` 驗收（會一併執行 dotnet build、dotnet test、dotnet format 與前端型別檢查）。

## 專案結構

- `apps/api/Api/`：ASP.NET Core 10 Web API，EF Core 搭配建案時選的資料庫（MariaDB／Pomelo、PostgreSQL／Npgsql 或 SQL Server，見 `deploy/modules/db-*.conf` 與 `Infrastructure/Persistence/Dialects/`）。每個業務功能有自己的 `Modules/<功能>/`，新增功能優先用 `node .studio/studio.mjs new api-module <功能代號>` 產生骨架（功能代號用複數英文，例如 `order-items`，路由與表名預設由它而來）。
- `apps/api/Api.Tests/`：xUnit 測試，目錄結構對應 `Modules/`。
- 每個可獨立執行的程式放 `apps/<應用>/`（例如 `apps/api`、`apps/web`）；之後加入的服務也放在 `apps/` 底下，例如媒體服務一律叫 `apps/media-server`。同一套程式服務多個站台時，站台各自的設定與頁面放 `sites/<站台>/`。
- `apps/web/`：Astro 靜態網站搭配 Vue 3 元件；呼叫後端一律經由 `shared/api/apiClient.ts`，API 位址由 `PUBLIC_API_BASE_URL` 決定（不填為同源 `/api`，開發時由 Vite proxy 轉送），元件與 `*Api.ts` 不自己組網址。前端的資料夾排法見下方「前端」。
- `Infrastructure/`：跨模組的基礎設施（DI 註冊、資料庫、登入與權限）。業務規則不放這裡。
- `Modules/Accounts/`：員工帳號、登入與帳號管理。`Modules/Access/`：角色、個人授權與有效權限計算。`Modules/Audit/`：稽核紀錄。勾選能力時另有 `Modules/Tenants/`（多組織）、`Modules/Departments/`（部門樹）、`Modules/Files/`（受控附件）、`Modules/Notifications/`（站內通知）、`Modules/Realtime/`（即時推送）與 `Modules/PublicSite/`（公開網站）。
- 選配模組以 `IAppModule` 自行註冊服務、以 `IModelContributor` 調整資料模型、以 `IPermissionGroup` 宣告權限，啟動時自動發現；基礎程式不引用選配模組，移除模組資料夾即可移除能力。

## 後端分層

- Controller 只處理路由、輸入驗證與回應格式；業務規則放 Service；資料存取放模組的 `Data/`（Repository 介面與實作、Entity）。
- Service 透過 Repository 介面取得資料，不直接使用 `DbContext` 或 EF Core，也不回傳 `IActionResult`；這樣 Service 可以用假資料測試。
- 對外只回傳契約（`*Contracts.cs` 的 record），不把 Entity 直接序列化給前端。
- 外部輸入在 API 邊界驗證（DataAnnotations 或明確檢查），錯誤以 ProblemDetails 回應；錯誤訊息使用者看得懂，且不洩漏路徑、連線字串或 SQL。
- 每個錯誤回應都帶固定的 `errorCode`，格式為「資源.原因」的 snake_case（例如 `user.not_found`、`role.name_taken`）。Controller 以 `this.Fail(狀態碼, "資源.原因", 繁中說明)`（`Infrastructure/Http/ApiProblems.cs`）回傳；框架產生的錯誤（驗證失敗、未登入、沒有權限）自動補上 `request.invalid`、`auth.unauthenticated`、`auth.forbidden` 等通用代號。代號一經使用就不改名；前端依 `errorCode` 決定處理方式，不比對訊息文字。
- 路由一律 `api/<資源複數>`，kebab-case、不加版本號（例如 `api/audit-logs`、`api/users/{id}/grants`）。
- 會持續成長的資料列表（帳號、稽核紀錄、訂單等）以 `[FromQuery] ListQuery` 接收條件：`keyword`、`page`（從 1 起算）、`pageSize`（預設 20、上限 200）、`sort`（欄位代號，snake_case）、`desc`；回傳 `PagedResult<T>`，即 `{ total, page, pageSize, items }`。Repository 以 `SortColumns<T>` 登記可排序的欄位、`ToPageAsync` 分頁，排序最後再加上 id 讓分頁穩定。數量固定且不多的清單（角色、部門樹、租戶）可以直接回傳陣列。
- 業務查詢使用 EF Core/LINQ；原生 SQL 只限 migration 與維運腳本。資料表變更一律以 `npm run migrations:add -- <名稱>` 產生 migration，只新增、不改舊 migration。
- 資料庫命名由 `SnakeCaseNamingConvention` 統一轉成 snake_case：C# 屬性照常寫 PascalCase，不逐欄寫 `HasColumnName`，`ToTable` 只用 snake_case 複數表名。命名細則（`_at`／`_until`、`_date`、`is_`、`_id`、`_code`、`_json`）見開發準則的「資料庫命名與標準資料表」。
- 資料表與欄位都要以 `HasComment` 寫上繁體中文業務說明；studio check 會掃描 migration，缺少表或欄位註解的 `CREATE TABLE`／`AddColumn` 會被擋下。
- 程式不依賴某一種資料庫：不寫原生 SQL、不用 provider 專屬的型別與函式（例如 `MySqlException`、jsonb 運算子）；關鍵字搜尋寫 `欄位.ToLower().Contains(query.Term)`，各資料庫才都不分大小寫。真的需要資料庫專屬的行為時加在 `Infrastructure/Persistence/IDatabaseDialect` 與 `Dialects/` 的實作，例如唯一鍵衝突用 `DatabaseDialects.IsUniqueViolation`。
- 有索引或唯一鍵的字串欄位一律設定 `HasMaxLength`（SQL Server 不能替 nvarchar(max) 建索引）；`DatabaseDialectTests` 會以實際選用的資料庫檢查時間型別、註解、識別字長度與這一點。
- 主鍵一律 `long Id`（bigint 自動遞增）。網址或對外分享需要不可猜的編號時，另加 `Guid` 屬性（欄位名 `uuid`、唯一索引），主鍵仍是 id。
- 時間一律存 UTC：屬性用 `DateTime`，資料庫為 `DATETIME(6)`；精度與 UTC 轉換由 `AppDbContext` 統一設定，Entity 不逐欄設定。
- 每張表都有 `created_at`、`updated_at`（Entity 實作 `IHasTimestamps`）；業務資料表另加 `created_by`、`updated_by`（實作 `IHasActors`）。這四個欄位由 `AuditStampInterceptor` 在儲存時寫入，欄位註解由資料層補上，Service 不手動設定。
- 需要保留刪除紀錄的資料以 `ISoftDeletable` 軟刪除：只用 `deleted_at`（與 `deleted_by`），不加 `is_deleted`；呼叫 `Remove` 會自動改成填入刪除時間，查詢也會自動排除已刪除的資料，需要看到已刪除資料時明確使用 `IgnoreQueryFilters` 並說明原因。
- 列舉屬性一律加上 `.HasConversion<SnakeCaseEnumConverter<TEnum>>().HasMaxLength(50)`，存成英文小寫 snake_case 字串。
- 勾選的能力附有標準資料表時，表名、欄位名、型別與可否為空必須照規格；`Api.Tests/Infrastructure/DataModelConventionTests.cs` 會依 `.studio/conventions.json` 檢查命名、資料庫註解與標準資料表，這三個檔案都是規範固定檔。
- 列表的搜尋、篩選、排序、分頁一律由後端在資料庫查詢處理，前端只送條件，不拿整批資料自己過濾。
- 金額一律以 `decimal` 儲存並由後端計算，前端計算只作顯示。
- 非同步一律 `await`，並把 `CancellationToken` 往下傳；不可 `.Wait()` 或 `.GetAwaiter().GetResult()`。
- 時間使用注入的 `TimeProvider`，不直接呼叫 `DateTime.Now`，以便測試。

## 登入與權限

- 員工以電子郵件與密碼登入，取得兩種 token：**access token**（JWT，15 分鐘）只放前端記憶體並以 `Authorization: Bearer` 送出，不存 localStorage、sessionStorage 或 Cookie；**refresh token**（隨機值，14 天，每次換發輪替）只放在 HttpOnly、SameSite=Strict、`Path=/api/auth`、正式環境一定 Secure 的 Cookie，前端程式碰不到，資料庫只存雜湊。頁面重新整理後記憶體裡沒有 token，前端先呼叫 `/api/auth/refresh` 還原登入。
- 所有 API 預設要求登入；每個 Controller 都要明確標記 `[Authorize]`、`[Authorize(Policy = Permissions.X)]` 或公開端點的 `[AllowAnonymous]`（規範檢查會擋下沒有標記的 Controller）。公開端點要在註解說明為什麼公開。
- 權限代號格式為「資源.操作」：資源用單數 snake_case，操作用 `read`、`create`、`update`、`delete` 或具名的子功能（例如 `order.read`、`table_session.update`）。每個模組以實作 `IPermissionGroup` 的類別宣告自己的權限（含繁中資源與操作名稱），代號不可重複。角色擁有哪些權限存在資料庫，由管理畫面設定；程式碼不寫死角色名稱，Controller 依權限限制。
- 有效權限 =（角色權限 ∪ 未過期的個人加權）− 未過期的個人禁止，每個請求由 `IAccessEvaluator` 從資料庫計算；JWT 不放角色或權限。系統管理員角色（`seed_key = admin`）動態擁有全部權限，不能修改或刪除。
- 授權委派：操作者只能指派自己擁有的權限、不超過自己的資料範圍，不能調整自己的授權，也不能管理權限或範圍比自己大的帳號；這些檢查在 `AccessService`，新增管理功能時沿用。
- 需要依資料範圍限制的業務資料，Entity 實作 `IScopedRecord`（`OwnerUserId`、`DepartmentId`），查詢時以 `IAccessScopeResolver` 取得範圍再用 `ScopedRecords.VisibleTo` 過濾，不在前端過濾。
- 帳號、角色、授權等異動以 `IAuditTrail.Record` 寫入稽核紀錄，與異動在同一次 `SaveChanges`；不記錄密碼或 token。
- 多組織（勾選時）：Entity 以 `[TenantScoped(TenantScope.Required)]` 標記租戶資料，`tenant_id` 欄位、查詢過濾與寫入保護自動套用，不要手寫 `tenant_id` 條件；跨租戶查詢只限登入與平台管理，必須明確使用 `IgnoreQueryFilters` 並說明原因。
- 前端依 `/api/auth/me` 回傳的 `permissions` 決定顯示哪些功能，但這只是畫面；真正的檢查一律在後端。
- 帳號停用、改角色、改資料範圍、改個人授權或改密碼時要遞增 `AuthVersion`（授權版本），並撤銷該帳號的 refresh token：access token 每次請求都會確認帳號仍啟用、版本相同、這次登入沒有被撤銷，因此停用、登出與改權限立即生效，不必等 token 到期。
- 不記錄密碼、雜湊、access token 或 refresh token；登入失敗訊息不區分「帳號不存在」與「密碼錯誤」。
- 換發與登出靠 Cookie 驗證，所以必須帶自訂標頭 `X-Requested-With`，且 `Origin` 要是本站或 `Auth__AllowedOrigins` 列出的來源（擋跨站請求偽造）；CORS 只允許列出的來源，不使用萬用字元。
- 舊的 refresh token 在寬限秒數後又被使用，視為盜用：整次登入撤銷並寫警告紀錄（加上稽核紀錄能力後改寫稽核）；寬限時間內（多個分頁同時換發）只回 409 請重試。
- access token 的簽章金鑰 `Auth__AccessTokenKey` 是秘密，只放環境變數檔（見「安全與設定」），不可使用範例值。
- 第一個管理員以 `npm run users:create-admin -- <電子郵件>` 建立，密碼在終端機輸入，不放進參數或環境變數檔。

## 附件與檔案服務（勾選受控附件時）

- 檔案本體由 `apps/media-server` 保存，不經過 API、不存資料庫；資料庫只有 `files`（metadata）與 `file_attachments`（掛在哪一筆業務資料）。說明見 `apps/media-server/README.md`。
- 業務功能要收附件時：實作 `IFileOwnerPolicy`（`Modules/Files/FileOwners.cs`，以 `owner_type` 區分，例如 `quote`）並在模組註冊，依該筆業務資料的權限與資料範圍回傳能否讀寫；未註冊的類型一律拒絕。頁面用共用的 `FileUpload.vue` 與 `shared/api/filesApi.ts`，不自己寫上傳流程。
- 允許的檔案類型同時改 `Modules/Files/FileTypes.cs` 與 `apps/media-server/src/file-types.ts`（測試會比對兩邊一致）；不要加入可執行檔或 HTML、SVG 這類可在瀏覽器執行的類型。
- 下載一律先呼叫 `GET /api/files/{id}/download-url` 取得 5 分鐘的連結，不把 token、物件 key 或檔案服務的網址寫進頁面或資料庫。

## 站內通知（勾選時）

- 業務功能要發通知時注入 `INotificationSender`（`Modules/Notifications/INotificationSender.cs`），不直接寫 `notifications` 表。帶 `PermissionCode` 時只寫給擁有該權限的人；帶 `ResourceType`＋`ResourceId` 時，該業務模組要實作並註冊 `INotificationResourcePolicy`，依資料範圍回傳收件人看得到哪些資料，未註冊的類型一律看不到。
- 列表與未讀數會依收件人「目前」的權限與可見性再過濾一次；同一事件以 `DedupeKey` 去重。通知內容在產生時組好，不放收件人看不到的資料。
- 前端用共用的通知鈴鐺（`app/components/sessionWidgets/NotificationBell.vue`，`SessionBar` 自動放入）與 `pages/notifications/`，不自己輪詢。

## 即時推送（勾選時）

- 後端要推送時注入 `IRealtimePush`（`Infrastructure/Realtime/IRealtimePush.cs`），以「資源.動作」命名事件（例如 `notification.created`），只推收件人看得到的最少內容，畫面收到後再呼叫 API 取資料。沒有勾選時是不做事的實作，業務程式不用判斷。
- Hub 只有一個（`/api/hubs/app`），群組由伺服器依登入身分決定，不加可由瀏覽器呼叫的 Hub 方法；需要新的雙向操作時改用一般 API。
- 前端只用 `shared/realtime/useRealtime.ts`（共用一條連線、自動重連、`onReconnected` 補查），不自己建立 `HubConnection`。部署多個 API 實例前要加 Redis backplane。

## 公開網站（勾選時）

- 對外頁面使用 `app/layouts/PublicLayout.astro`（meta、canonical、Open Graph），不載入登入狀態；新增公開頁面時一併更新 `shared/site/siteConfig.ts` 的選單與 `publicPages`（sitemap）。後台與登入頁維持 `BaseLayout`（noindex）。
- 給訪客的 API 放在 `api/public/<資源>`，Controller 加 `[AllowAnonymous]`，只提供 GET 與可公開的欄位；`AnonymousEndpointTests` 會擋下清單以外允許匿名的端點。前端以 `shared/api/publicNewsApi.ts` 的方式匿名呼叫，不經過會換發登入的 `requestJson`。
- 網站是靜態輸出：資料庫的內容（例如最新消息）由瀏覽器讀取，搜尋引擎收錄有限；需要每則內容都被收錄時再評估改成伺服器端輸出。

## 前端

- 資料夾排法（`apps/web/src/`）：
  - `pages/<功能>/`：頁面路由（`index.astro`），頁面私有的元件與工具放同一層的 `_components/`（底線開頭的資料夾不會變成路由）。例如帳號管理在 `pages/admin/users/index.astro` 與 `pages/admin/users/_components/UsersPage.vue`。
  - `app/`：全站共用的外框與元件：`app/components/`（`AdminShell`、`BaseCard`、`DataTable`、`FormField` 等）、`app/layouts/`、`app/adminNav.ts`。
  - `shared/`：不含畫面的共用程式：`shared/api/`（`apiClient.ts` 與各 `*Api.ts`）、`shared/types/`、`shared/table/`（表格與列表條件）、`shared/session/`。
  - 跨資料夾的 import 用 `@/`（對應 `src/`），同資料夾用 `./`。
- 管理頁放 `pages/admin/`，共用外框 `app/components/AdminShell.vue` 負責登入檢查與管理選單；選配能力在自己的 `pages/admin/<功能>/_components/` 放 `navEntry.ts` 即自動加入選單。
- 資料列表一律使用 `app/components/DataTable.vue`（TanStack Table）：欄位以 `shared/table/dataTable.ts` 的 `dataColumns<T>()` 定義，條件用 `ListQuery`，排序或換頁時表格送出 `change`，頁面帶著新條件重新呼叫 API。頁面不可使用 `a-table` 或手寫 `<table>`（規範檢查會擋下）；需要新的表格功能時擴充 `DataTable`。
- 重複出現的介面要抽成元件：同一種結構第二次出現就評估，第三次出現必須抽成元件，不可複製貼上再修改。外觀差異用 props 或 variant 表達，設計值集中定義。跨頁共用的元件放 `app/components/`，單一頁面私有的放該頁的 `_components/`。修改共用元件前先搜尋所有使用處並一併驗證。新元件可用 `node .studio/studio.mjs new ui-component <名稱> --dir pages/<頁面>/_components`（共用時 `--dir app/components`）產生。
- 呼叫 API 的函式集中在 `shared/api/*Api.ts`，函式名稱以 `Api` 結尾；元件不直接組網址。API 失敗時拋出的 `ApiError` 帶有 `status` 與 `errorCode`，畫面依 `errorCode` 判斷要顯示什麼或導向哪裡。
- TypeScript 使用明確型別或 `unknown`；多個函式參數以具名物件傳入。
- 站內連結與跳轉一律經 `shared/routing/appPath.ts` 的 `appPath('/admin')` 組出（Astro 頁面用 `import.meta.env.BASE_URL`），不可寫死 `href="/…"` 或 `location.assign('/…')`；專案可能掛在 `/<專案代號>/` 子路徑下（`OUTER_BASE_PATH`），studio check 會擋下寫死的根路徑。
- Vue 單檔元件與 TS 的多行區塊註解（`/* … */`）內，不可出現 `*/` 或含 `*/` 的樣式（例如 glob、正規式），會提早閉合註解而建置失敗；一般註解用 `//`。studio check 會檢查這一點。

## 註解與文件

- 介面、註解、錯誤文案與開發文件用繁體中文，程式識別字用英文。
- 契約層要完整文件化：C# 的公開 Controller、Service、契約、Entity 與列舉使用 XML 文件註解（`/// <summary>`、`<param>`、`<returns>`），列舉常數逐一說明；前端的 API 函式、共用工具與重要型別使用 JSDoc，檔案第一行以 `@file` 說明職責。
- 內部實作只寫「為什麼」，不寫「做什麼」：只在隱藏限制、不明顯的業務決策、繞過問題的寫法或會讓人意外的行為時才寫註解。
- 單一程式檔原則上不超過 1000 行；超過時 studio check 會提出警告（不擋提交），請依職責拆檔。

## 安全與設定

- 環境變數檔：本機開發用 `.env.<模式>-<應用>.local`（例如 API 的 `.env.development-api.local`、前端的 `.env.development-web.local`），部署用 `deploy/.env.<環境>`（例如 `deploy/.env.production`）。這些檔案都不進版控；每個檔案都附同名加 `.example` 的範本並隨設定一起更新。npm 指令以 `scripts/run-with-env.mjs <檔案> -- <指令>` 載入對應的檔案。
- 秘密（連線字串、金鑰）只放環境變數檔，不寫進 `appsettings*.json`、程式碼或範本。
- `Directory.Build.props`、`.editorconfig`、`global.json` 是規範固定檔，修改需由負責人審查後重新執行 `studio lock`。

## 部署

- 部署機制在 `deploy/`，操作步驟見 `deploy/DEPLOY-FLOW.md`。一支指令部署到任何環境：`./deploy/deploy.sh --environment=<development|demo|production>`（Windows 用同名的 `.ps1`，參數相同）。
- 環境差異只放 `deploy/.env.<環境>`（不進版控，範本 `.env.<環境>.example`），專案差異放 `deploy/deploy.conf`；腳本本身（`deploy`、`dc`、`compose-lib`、`backup`、`restore`、`ensure-shared-db`、`repair-after-wakeup` 的 `.sh` 與 `.ps1`）是藍圖固定檔，不可修改，有問題回報到藍圖。
- 資料庫用主機上的共用資料庫（種類由建案時選定），本專案只有自己的資料庫與帳號（`deploy.conf` 的 `DB_NAME`、`DB_USER`）；schema 變更以 `--migrate` 用一次性容器套用，全新資料庫用 `--bootstrap` 一併建立第一個管理員。
- 新增服務、volume 或環境變數時，同步更新 `deploy/compose.yaml`、三個 `.env.<環境>.example`、`deploy.conf` 的 `BACKUP_VOLUMES` 與 `DEPLOY-FLOW.md`；`.sh` 與 `.ps1` 必須成對，範本裡的密碼與金鑰只能留空或 `change-me…`，studio check 會檢查。
- 前端對外路徑前綴 `OUTER_BASE_PATH` 在建置前端映像時寫入，改了前綴必須重新建置（或重新 `export-images`）；API 的 refresh cookie Path 依同一個值設定。

## 驗證

修改後執行 `npm run check`（studio 規範、dotnet build／test／format、前端型別檢查）與 `npm run build`。新增或修改業務規則時補上對應的 Service 測試。

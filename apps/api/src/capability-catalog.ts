/** @file 專案範本可勾選的能力目錄與相依解析；純資料與純函式，不讀取設定或資料庫。前端的勾選結果一律由此重新解析，不信任畫面上的停用狀態。 */

/** 目錄版本；能力內容或相依關係改變時遞增，並寫入聊天的選擇快照，讓接手者知道專案採用哪一版規範。 */
export const catalogVersion = '1.9.0';
/** 畫面分組：共同規範、產品模組、資料庫、入口拓撲、交付方式。拓撲與交付分開，避免單選群組排除「多站＋離線」這類可行組合。 */
export type CapabilityGroup = 'rules' | 'modules' | 'database' | 'topology' | 'delivery';
/** 範本對能力的設定：必要不可取消、預設勾選、選配、此範本不提供。 */
export type CapabilityLevel = 'required' | 'default' | 'optional' | 'off';
/** 實際交付程度：規劃中、僅規範就緒、程式範本待驗證、可建立。只有 ready 代表已有通過驗證的可執行模組。 */
export type CapabilityStatus = 'planned' | 'rules_ready' | 'template_pending' | 'ready';
/** 程式分層：backend 為 API 與資料庫，frontend 為畫面；純前端或純後端範本只含其中一層。 */
export type CodeLayer = 'backend' | 'frontend';
/** 完整的前後端範本所含的分層；藍圖未宣告分層時視為兩層都有。 */
export const codeLayers: readonly CodeLayer[] = ['backend', 'frontend'];
/** 一項可勾選的能力，同時描述要導入的規範與驗收方式。 */
export interface Capability {
  /** 穩定代號，寫入聊天快照與新專案的 AGENTS.md；發布後不可改名。 */ id: string;
  /** 畫面顯示名稱。 */ name: string;
  /** 所屬分組，決定畫面區塊。 */ group: CapabilityGroup;
  /** 目錄的預設設定；範本可覆寫，但目錄標為必要的項目不可降級。 */ level: CapabilityLevel;
  /** 目前交付程度，避免把只有規範的項目說成已實作。 */ status: CapabilityStatus;
  /** 一句話說明用途，顯示在勾選項目下方。 */ summary: string;
  /** 必須同時啟用的能力代號；勾選時自動連帶加入。 */ requires: string[];
  /** 不可同時啟用的能力代號；建立前必須由使用者解決。 */ conflicts: string[];
  /** 單選群組代號（例如 database）：同一群組恰好啟用一項，畫面以單選呈現；使用者都沒選時自動採用群組中 level 為 default 的項目。 */ choice?: string;
  /** 注入開發者指示的規範條文，建立專案時必須遵守。 */ rules: string[];
  /** 交付時要回報結果的驗證項目。 */ verification: string[];
  /** 只適用於某一層；範本缺少這一層時不提供這項能力。省略代表兩層都適用。 */ appliesTo?: CodeLayer;
  /** 這項能力的標準資料表；勾選後寫進專案規範，所有專案同一能力使用相同的表名、欄位名、型別與可否為空。 */ dataModel?: DataTable[];
}

/** 與程式語言無關的欄位型別：bigint／int 整數、string 字串、bool 布林、datetime 時間點（6 位小數、存 UTC：MariaDB DATETIME(6)、PostgreSQL timestamptz(6)、SQL Server datetime2(6)）、date 日期、time 時刻、decimal 金額或比率、uuid 全域識別碼、json 以字串保存的 JSON。 */
export type DataColumnType = 'bigint' | 'int' | 'string' | 'bool' | 'datetime' | 'date' | 'time' | 'decimal' | 'uuid' | 'json';
/** 標準資料表的一個欄位。 */
export interface DataColumn {
  /** 資料庫欄位名稱（snake_case）。 */ name: string;
  /** 欄位型別，各語言對應到自己的型別。 */ type: DataColumnType;
  /** 是否可為空；省略代表不可為空。 */ nullable?: boolean;
  /** 欄位的業務意義，同時作為資料庫欄位註解的建議內容。 */ comment: string;
}
/** 標準資料表；欄位只列必要欄位，專案可以增加欄位，但不可改名、刪除或改變型別與可否為空。 */
export interface DataTable {
  /** 資料表名稱（snake_case 複數）。 */ name: string;
  /** 資料表的業務意義。 */ comment: string;
  /** true 代表為其他能力的資料表補欄位：只有該表存在時才檢查，也不算作「已實作這項能力」的依據。 */ extend?: boolean;
  /** 啟用多組織時是否屬於租戶：required 加上不可為空的 tenant_id 並讓唯一鍵改成租戶內唯一；optional 加上可為空的 tenant_id（平台層資料為空）。只在目錄內使用，展開後不保留。 */ tenant?: 'required' | 'optional';
  /** 必要欄位，依建議的欄位順序排列。 */ columns: DataColumn[];
  /** 唯一鍵（主鍵或唯一索引），每組列出欄位名稱。 */ unique?: string[][];
}

/** 所有資料表共用的建立時間欄位。 */
const createdAt: DataColumn = { name: 'created_at', type: 'datetime', comment: '建立時間（UTC）' };
/** 所有資料表共用的最後更新時間欄位；新增時與建立時間相同。 */
const updatedAt: DataColumn = { name: 'updated_at', type: 'datetime', comment: '最後更新時間（UTC）' };
/** 每張表都有的時間欄位：建立與最後更新時間。 */
const timestamps: DataColumn[] = [createdAt, updatedAt];
/** 業務表（使用者在畫面上建立或維護的資料）另加的操作者欄位；系統自動執行時為空。 */
const actorColumns: DataColumn[] = [
  { name: 'created_by', type: 'bigint', nullable: true, comment: '建立者帳號；系統自動建立時為空' },
  { name: 'updated_by', type: 'bigint', nullable: true, comment: '最後更新者帳號；系統自動更新時為空' },
];
/** 業務表的稽核欄位：時間欄位加上操作者。 */
const businessAudit: DataColumn[] = [...timestamps, ...actorColumns];
/** 以自動遞增整數作為主鍵的識別碼欄位。 */
const idColumn: DataColumn = { name: 'id', type: 'bigint', comment: '識別碼' };

/** 共同的資料庫命名規範；所有專案都適用，也是各能力標準資料表遵循的格式。 */
const dataNamingRules = [
  '資料表名稱用 snake_case 複數（例如 users、audit_logs），欄位名稱用 snake_case；程式內的類別與屬性仍依語言慣例命名，由 ORM 或對應設定統一轉成 snake_case，不逐欄手寫欄位名稱。',
  '主鍵為 id（bigint 自動遞增）；外鍵為「單數表名_id」（例如 user_id、department_id）。網址需要不可猜的編號時（公開連結、分享頁），另加 uuid 欄位（例如 public_id，唯一索引）放在網址，不以 id 對外；內部關聯仍用 id。',
  '時間點欄位以 _at 結尾、截止時間可用 _until 結尾（例如 created_at、revoked_at、locked_until），型別一律是 6 位小數、存 UTC 的時間型別（MariaDB DATETIME(6)、PostgreSQL timestamptz(6)、SQL Server datetime2(6)），顯示時才轉成使用者時區；日期以 _date 結尾；布林以 is_、has_ 或 can_ 開頭；代號以 _code 結尾；JSON 內容以 _json 結尾；金額與比率用 decimal。',
  '每張資料表都有 created_at 與 updated_at（6 位小數的 UTC 時間，新增時兩者相同）；業務表（使用者在畫面上建立或維護的資料）另加 created_by 與 updated_by（操作者帳號，系統自動執行時為空）。這些欄位由資料層在儲存時統一寫入，不在各 Service 手動設定。',
  '需要保留刪除紀錄時一律用 deleted_at 軟刪除（NULL 代表未刪除），需要記錄操作者時加 deleted_by；不使用 is_deleted 等布林旗標。查詢預設排除已刪除資料，唯一鍵要考慮已刪除的資料是否仍佔用。',
  '狀態與列舉存英文小寫 snake_case 字串（例如 open、department_tree），不存數字，也不存程式列舉的原名大小寫。',
  '每張資料表與每個欄位都要有繁體中文的資料庫註解，說明業務意義、單位與可為空的條件：MariaDB 為 COMMENT，PostgreSQL 為 COMMENT ON TABLE／COLUMN，SQL Server 為 sp_addextendedproperty 的 MS_Description；EF Core 一律寫 HasComment，由 migration 產生對應語法。新增的 migration 或 SQL 由規範檢查自動確認。',
  '資料庫種類在建案時選定（MariaDB、PostgreSQL 或 SQL Server，未選時為 MariaDB），資料存取用 EF Core（Node 範本為其既有的 ORM）。程式不依賴某一種資料庫的專屬語法或函式，確實需要時集中在資料層的資料庫設定（例如 ASP.NET 範本的 IDatabaseDialect）；建案後要換資料庫或改用其他存取方式（例如 Dapper）時，先向使用者確認並寫進 AGENTS.md。',
  '權限代號格式為「資源.操作」：資源用單數 snake_case，操作用 read、create、update、delete 或具名的子功能（例如 user.read、table_session.update）；資料範圍的值固定為 own、department、department_tree、tenant。',
  '勾選的能力附有「標準資料表」時，必須使用規格中的表名、欄位名、型別與可否為空，同一能力的資料表一起建立；可以增加欄位，但不可改名、刪除或改變語意。規格沒有涵蓋的新資料表同樣遵守上述命名。',
];

/** 能力目錄。順序即畫面與指示的顯示順序；被依賴的項目排在依賴它的項目之前。 */
export const catalog: Capability[] = [
  { id: 'naming-zh', name: '繁體中文與檔案命名', group: 'rules', level: 'required', status: 'rules_ready', summary: '文字用繁體中文、識別字用英文，檔案命名沿用範本慣例。', requires: [], conflicts: [],
    rules: [
      '介面文字、註解、錯誤訊息、文件與 commit 訊息使用繁體中文；程式識別字、API 路徑、資料表與環境變數保留英文。',
      '新增檔案與目錄前先比對範本中同類檔案的命名方式並沿用，不自創第二種慣例。',
      '倉庫頂層以 apps/<應用> 放各應用（例如 apps/api、apps/web），其他可獨立啟動的服務也放在 apps/ 下；檔案與媒體服務統一命名為 apps/media-server；同一專案有多個前端站台時統一放在 sites/<站台>/。',
      '環境變數檔：本機開發用 .env.<模式>-<應用>.local（例如 .env.development-api.local），部署用 deploy/.env.<環境>（例如 deploy/.env.production）；真正的環境變數檔都不進版控，另附同名加 .example 的範本（例如 .env.development-api.local.example）。',
      'AGENTS.md 是唯一的規範來源；CLAUDE.md 只放一行 @AGENTS.md 指向它，不另寫規則，避免兩份規範不一致。',
      '單一程式檔原則上不超過 1000 行，超過時依職責拆分；規範檢查會對超過的檔案提出警告。',
    ],
    verification: ['抽查新增檔案的命名與範本同類檔案一致', '規範檢查的「檔案行數」沒有警告，或已說明保留原因'] },
  { id: 'semantic-comments', name: '完整語意註解', group: 'rules', level: 'required', status: 'rules_ready', summary: '檔案、函式、參數、型別欄位、狀態與元件契約都說明用途，方便其他 AI 與同事接手。', requires: [], conflicts: [],
    rules: ['每個檔案以檔頭註解說明負責的功能、所屬流程與安全邊界。', '公開與內部函式都說明用途；有參數或回傳值時補充業務意義、限制與必要的副作用（TS/JS 用 JSDoc，C# 用 XML Doc）。', '型別、interface、DTO、entity 與 enum 逐欄位或逐值說明語意、合法值、單位、關聯，以及可省略或為 null 的條件；資料庫欄位說明同步維護。', '前端狀態（state、ref、computed 等）說明影響的畫面或流程與資料來源；元件的每個 prop 與事件說明由誰提供、觸發時機與 payload 語意。', '內部邏輯只在涉及不明顯的限制、授權、時區、取整、併發或相容處理時補上原因，不逐行翻譯語法；註解不可只重述名稱、捏造業務意義或寫尚未實作的保證。'],
    verification: ['抽查新增的函式、型別欄位、狀態與元件契約都有說明用途的註解'] },
  { id: 'data-naming', name: '資料庫命名與標準資料表', group: 'rules', level: 'required', status: 'rules_ready', summary: '資料表與欄位一律 snake_case，常用欄位與權限代號格式固定，勾選的能力使用同一套標準資料表。', appliesTo: 'backend', requires: [], conflicts: [],
    rules: dataNamingRules,
    verification: ['藍圖附的資料模型檢查（例如資料庫命名與標準資料表測試）通過', '抽查新增資料表與欄位的命名、型別與資料庫註解符合規範'] },
  { id: 'layering-contracts', name: '分層、契約同步與驗證', group: 'rules', level: 'required', status: 'rules_ready', summary: '前後端責任分工、契約與文件同步更新，交付時附驗證結果。', requires: [], conflicts: [],
    rules: [
      'HTTP 層只處理請求、回應與授權，業務邏輯放在 service，資料存取集中在資料層；頁面私有的元件與服務就近存放，真正跨頁使用才提升到共用區。',
      '後端每個業務功能一個 Modules/<功能>/（Controller、Service、契約），Repository 與 Entity 放在該模組的 Data/；跨模組的基礎設施放 Infrastructure/。',
      'API 路由為 api/<複數資源>，路徑用 kebab-case（例如 api/audit-logs、api/users/{id}/grants），不加版本號。',
      '錯誤一律回 ProblemDetails，並固定帶 errorCode 擴充欄位，格式為「資源.原因」的 snake_case（例如 quote.not_found、user.email_taken、request.invalid）；title 是給使用者看的繁中說明，前端依 errorCode 決定顯示的文案與處理方式，不比對 title 文字。',
      '會持續成長的資料列表統一用 ListQuery：keyword（關鍵字）、page（從 1 開始）、pageSize（預設 20、上限 200），排序用 sort（欄位代號）與 desc（是否遞減）；回傳 { total, page, pageSize, items }。搜尋、篩選、排序與分頁都在後端的資料庫查詢處理，前端只送條件；數量固定且很少的清單（例如角色、選項）可直接回傳陣列。',
      'API、DTO、狀態、migration 或設定變更時，同步更新前端型別與呼叫封裝、契約文件及相關說明。',
      '所有外部輸入在後端驗證。',
      '每個新 endpoint 至少有成功與越權或無效輸入兩種測試案例；畫面處理載入、錯誤與空狀態。',
      'Vue 單檔元件與 TS／JS 的多行區塊註解內不可出現 */ 字樣（例如 glob 的 **/ 或正規式），會提早閉合註解讓 Vite 建置失敗；這類內容改用 // 註解，規範檢查會自動抓出。',
      '交付時逐項回報驗證結果（通過、失敗、略過及原因），不以頁面可載入或範例數字宣稱完成。',
    ],
    verification: ['型別檢查通過', '建置通過', '測試通過，並列出略過項目與原因'] },
  { id: 'reusable-ui', name: '重複 UI 元件化', group: 'rules', level: 'required', status: 'rules_ready', summary: '重複出現的介面抽成元件，改一處即全站一致，不必逐頁連帶修改。', appliesTo: 'frontend', requires: [], conflicts: [],
    rules: [
      '專案有前端時適用：相同或只差文字、資料的介面結構（按鈕、卡片、表單欄位、表格列、徽章、對話框、清單項目等），第二次出現就評估抽成元件，第三次出現必須抽成元件，不可複製貼上再修改。',
      '同類介面的外觀差異以 props 或 variant 表達（例如 variant、size、tone），不複製一份元件再改樣式；顏色、間距、字級等設計值集中在一處定義，不在各元件寫死。',
      '抽出元件後，所有既有使用處都改用該元件，不留下舊的複製版本；同一份資料重複渲染時用陣列與 map，不逐項手寫。',
      '修改共用元件前先搜尋所有使用處，評估影響並一併驗證；需要只影響單一處的差異時新增 prop，不在共用元件內判斷呼叫端身分。',
      '只出現一次、或只是外觀碰巧相似但業務意義不同的介面不預先抽象。元件存放位置依分層規範：單一頁面私有的就近存放，跨頁使用才放共用元件區。',
      '前端頁面依功能分資料夾：pages/<功能>/ 放頁面入口，頁面私有的元件放 pages/<功能>/_components/；跨頁共用的元件放 app/components/（版面放 app/layouts/），API 呼叫、型別與表格設定等共用程式放 shared/（例如 shared/api、shared/types、shared/table）。',
      '資料列表一律使用共用的 DataTable 元件（TanStack Table），排序與分頁事件交給頁面帶著 ListQuery 重新呼叫 API；頁面不可直接使用 a-table 或自己寫 <table>。',
    ],
    verification: ['交付時列出新增或修改的共用元件及其使用處', '藍圖驗收的「重複 UI」檢查沒有未處理項目，或已說明保留原因', '列表頁都使用共用 DataTable，沒有頁面自寫表格'] },
  { id: 'auth-login', name: '帳號登入', group: 'modules', level: 'default', status: 'rules_ready', summary: '帳號密碼登入、可輪替與撤銷的 refresh token、登入狀態失效。', requires: [], conflicts: [],
    rules: ['access token 短效；refresh token 存於 HttpOnly cookie，伺服器只保存雜湊，可輪替、可撤銷，並處理舊 token 重用。token 時效依產品需求設定。', '帳號停用、密碼或授權異動時遞增授權版本，使舊登入失效並更新相關快取；長連線與背景工作要有自己的重新驗證或斷線策略。', '拒絕回應採一致策略，區分需要登入與缺少權限；不洩漏不可見資料是否存在，也不記錄密碼與完整 token。'],
    verification: ['登入、換發、登出與帳號停用後舊 token 失效的 API 測試'],
    dataModel: [
      { name: 'users', comment: '帳號', tenant: 'optional', unique: [['email']], columns: [
        idColumn,
        { name: 'email', type: 'string', comment: '登入用電子郵件（小寫，全系統唯一）' },
        { name: 'display_name', type: 'string', comment: '顯示名稱' },
        { name: 'password_hash', type: 'string', comment: '密碼雜湊，不存明碼' },
        { name: 'is_active', type: 'bool', comment: '是否啟用；停用後既有登入立即失效' },
        { name: 'auth_version', type: 'int', comment: '授權版本；停用、改密碼或改權限時遞增，使舊 access token 失效' },
        { name: 'failed_login_count', type: 'int', comment: '連續登入失敗次數' },
        { name: 'locked_until', type: 'datetime', nullable: true, comment: '登入鎖定到期時間（UTC），未鎖定為空' },
        ...businessAudit,
      ] },
      { name: 'refresh_tokens', comment: 'refresh token，只存雜湊', unique: [['token_hash']], columns: [
        idColumn,
        { name: 'user_id', type: 'bigint', comment: '所屬帳號' },
        { name: 'family_id', type: 'uuid', comment: '同一次登入輪替出的 token 共用的識別碼，偵測重複使用時整組撤銷' },
        { name: 'token_hash', type: 'string', comment: 'token 的雜湊值' },
        { name: 'created_at', type: 'datetime', comment: '簽發時間（UTC）' },
        { name: 'expires_at', type: 'datetime', comment: '到期時間（UTC）' },
        { name: 'used_at', type: 'datetime', nullable: true, comment: '已換發的時間（UTC），未使用為空' },
        { name: 'revoked_at', type: 'datetime', nullable: true, comment: '撤銷時間（UTC），未撤銷為空' },
        updatedAt,
      ] },
    ] },
  { id: 'audit-log', name: '稽核紀錄', group: 'modules', level: 'optional', status: 'rules_ready', summary: '帳號、授權與關鍵業務異動可追溯。', requires: ['auth-login'], conflicts: [],
    rules: ['帳號與授權異動寫入稽核紀錄，包含操作者、目標、時間與必要的變更前後內容；有租戶時一併記錄租戶。', '稽核紀錄不含密碼、完整 token 或其他秘密。'],
    verification: ['授權異動後可查到對應稽核紀錄'],
    dataModel: [
      { name: 'audit_logs', comment: '稽核紀錄，只能新增', tenant: 'optional', columns: [
        idColumn,
        { name: 'actor_user_id', type: 'bigint', nullable: true, comment: '操作者帳號；系統自動執行時為空' },
        { name: 'actor_name', type: 'string', comment: '操作當下的操作者顯示名稱' },
        { name: 'action', type: 'string', comment: '動作代號，格式為「資源.動作」（例如 user.create）' },
        { name: 'target_type', type: 'string', comment: '目標資源類型' },
        { name: 'target_id', type: 'string', nullable: true, comment: '目標資源識別碼' },
        { name: 'summary', type: 'string', comment: '給人看的異動摘要' },
        { name: 'before_json', type: 'json', nullable: true, comment: '變更前內容，不含秘密' },
        { name: 'after_json', type: 'json', nullable: true, comment: '變更後內容，不含秘密' },
        ...timestamps,
      ] },
    ] },
  { id: 'permissions', name: '角色權限與資料範圍', group: 'modules', level: 'default', status: 'rules_ready', summary: '採報價系統模式：角色、個人加權／禁止與期限、功能權限與資料範圍分離。', requires: ['auth-login', 'audit-log'], conflicts: [],
    rules: ['每個受保護操作依序通過：身分有效、租戶範圍正確、功能權限允許、資料範圍允許、業務條件允許；未授權的功能預設拒絕。', '權限目錄以「資源 × 操作（read、create、update、delete）× 子功能」表達並集中管理，各畫面不可自行發明權限代號。', '有效權限 =（（角色授權 ∪ 個人加權）− 個人禁止）∩ 租戶權限上限；個人禁止優先，加權與禁止支援有效期限，只計算目前有效的設定。', '資料範圍（own、department、department_tree、tenant）與功能權限分開計算；每類資源在共用的存取服務中明確定義 own 與寫入條件，子資源從業務根物件繼承可見性但仍需自身操作權限。', '列表、明細、搜尋、匯出、統計、通知與附件套用同一套資料範圍；敏感欄位在 API 回應中限制，不只在畫面隱藏。', '授予者不得給出自己沒有的功能權限或超過自身的資料範圍；角色新增、修改與指派都要檢查，不能藉由改自己的角色或部門提權。', 'API 是最終授權來源；前端選單、路由清單與按鈕控制只改善操作體驗。管理介面提供角色權限矩陣、個人加權／禁止與合併後有效權限預覽。', '角色名稱、業務資源與委派策略由新產品定義，不沿用報價系統的業務、會計等角色；seeder 可重複執行且不補回管理者已收回的授權。'],
    verification: ['直接呼叫 API 的結果與功能權限一致，隱藏按鈕以外的路徑無法繞過', '個人禁止壓過角色與個人加權，臨時授權到期後失效', '管理者無法透過角色指派或資料範圍修改自行提權', 'seeder 重複執行不覆蓋自訂設定'],
    dataModel: [
      { name: 'roles', comment: '角色', tenant: 'required', unique: [['name']], columns: [
        idColumn,
        { name: 'name', type: 'string', comment: '角色名稱' },
        { name: 'description', type: 'string', nullable: true, comment: '角色說明' },
        { name: 'seed_key', type: 'string', nullable: true, comment: '由預設角色產生時的代號；自訂角色為空' },
        ...businessAudit,
      ] },
      { name: 'role_permissions', comment: '角色擁有的功能權限', tenant: 'required', unique: [['role_id', 'permission_code']], columns: [
        { name: 'role_id', type: 'bigint', comment: '所屬角色' },
        { name: 'permission_code', type: 'string', comment: '權限代號，格式為「資源.操作」' },
        ...timestamps,
      ] },
      { name: 'user_grants', comment: '個人加權與禁止', tenant: 'required', columns: [
        idColumn,
        { name: 'user_id', type: 'bigint', comment: '對象帳號' },
        { name: 'permission_code', type: 'string', comment: '權限代號' },
        { name: 'effect', type: 'string', comment: '效果：grant 加權、deny 禁止；禁止優先' },
        { name: 'reason', type: 'string', nullable: true, comment: '授權原因' },
        { name: 'granted_by_user_id', type: 'bigint', comment: '設定者帳號' },
        { name: 'expires_at', type: 'datetime', nullable: true, comment: '到期時間（UTC），永久有效為空' },
        { name: 'revoked_at', type: 'datetime', nullable: true, comment: '撤銷時間（UTC），未撤銷為空' },
        ...businessAudit,
      ] },
      { name: 'users', comment: '帳號的角色與資料範圍', extend: true, columns: [
        { name: 'role_id', type: 'bigint', nullable: true, comment: '角色；尚未指派為空' },
        { name: 'data_scope', type: 'string', comment: '資料範圍：own、department、department_tree、tenant' },
      ] },
    ] },
  { id: 'multi-tenant', name: '多公司／多組織', group: 'modules', level: 'optional', status: 'rules_ready', summary: '多個公司或組織共用系統，資料以租戶隔離並可切換。', requires: ['auth-login', 'permissions'], conflicts: [],
    rules: ['租戶身分只來自已驗證的登入上下文；URL、query 與 body 的 ID 只是操作目標，不能單獨作為授權依據。', '讀取在資料查詢階段套用租戶隔離；新增、修改、刪除檢查歸屬，禁止修改歸屬欄位來跨租戶搬移資料。', '分開平台管理與租戶管理範圍；平台管理能力不自動等同任意租戶業務資料的讀寫權。', '隔離方案（共用資料庫的列範圍，或每租戶獨立資料庫）在建立前向使用者確認並寫入 AGENTS.md，兩種方案不可混用。'],
    verification: ['更換 URL、body 或 query 的目標 ID 仍不能跨租戶讀寫資料'],
    dataModel: [
      { name: 'tenants', comment: '租戶（公司或組織），平台層資料', unique: [['name']], columns: [
        idColumn,
        { name: 'name', type: 'string', comment: '租戶名稱' },
        { name: 'is_active', type: 'bool', comment: '是否啟用；停用後該租戶的帳號不能登入' },
        { name: 'permission_ceiling_json', type: 'json', nullable: true, comment: '租戶可使用的權限上限（權限代號清單）；為空代表不限制' },
        ...businessAudit,
      ] },
    ] },
  { id: 'department-tree', name: '部門樹', group: 'modules', level: 'optional', status: 'rules_ready', summary: '樹狀部門結構，供 department 與 department_tree 資料範圍使用。', requires: ['permissions'], conflicts: [],
    rules: ['部門形成樹狀結構並維護上下層關係，供資料範圍查詢使用；沒有部門的帳號，其部門範圍退回 own。', '建立或移動資料時，可選的部門受操作者資料範圍限制，避免把資料建到自己看不到的部門。'],
    verification: ['own、部門、部門樹與全租戶範圍各有一個可見性測試案例'],
    dataModel: [
      { name: 'departments', comment: '部門樹（例如區域、門市）', tenant: 'required', unique: [['parent_id', 'name']], columns: [
        idColumn,
        { name: 'parent_id', type: 'bigint', nullable: true, comment: '上層部門；最上層為空' },
        { name: 'type', type: 'string', comment: '部門類型代號（例如 region、store），值由專案定義' },
        { name: 'name', type: 'string', comment: '部門名稱，同一上層內不可重複' },
        { name: 'is_active', type: 'bool', comment: '是否啟用' },
        ...businessAudit,
      ] },
      { name: 'users', comment: '帳號所屬部門', extend: true, columns: [
        { name: 'department_id', type: 'bigint', nullable: true, comment: '所屬部門；沒有部門的帳號資料範圍退回 own' },
      ] },
    ] },
  { id: 'controlled-files', name: '受控附件', group: 'modules', level: 'optional', status: 'rules_ready', summary: '先授權再上傳或下載；檔案本體由獨立的檔案服務保存，資料庫只存 metadata。', requires: ['auth-login', 'permissions'], conflicts: [],
    rules: [
      'API 決定授權並簽發限定用途、檔案與有效期間的 token（上傳 30 分鐘、下載 5 分鐘）；檔案服務只驗證 token、大小與檔頭並計算雜湊，不直接讀取業務資料庫。上傳與下載的檔案本體不經過 API。',
      '存檔完成後由檔案服務以內部秘密回呼 API，API 核對大小後才把附件標示為可用（status ready）；回呼端點不經 nginx 對外開放。資料庫只存 metadata（files）與業務資料關聯（file_attachments），不存檔案內容。',
      '附件一律掛在業務資料上（owner_type＋owner_id），由該業務類型註冊的授權決定能否讀寫；未註冊的類型一律拒絕。列表、下載與刪除每次都重新檢查權限與資料範圍，看不到的檔案一律回 404，不洩漏是否存在。',
      '允許的檔案類型以副檔名白名單加檔頭比對決定，API 與檔案服務各有一份且由測試確認一致；同一個檔案不可重複存入或覆蓋，已存在時回衝突。',
      '刪除為軟刪除；逾時未完成的上傳與刪除超過保留天數的檔案，由 API 的清理工作通知檔案服務清除物件，暫存由檔案服務自己定期清除。',
      '儲存預設為檔案服務的本機 volume（部署腳本一併備份與還原）；改用 S3 相容物件儲存時，帳號只授權該 bucket，不使用儲存服務的管理者帳號。',
      '頁面上傳一律使用共用的上傳元件與 API 封裝，不自行實作上傳流程；下載前向 API 取得短效連結，不把 token 或物件路徑寫進頁面。',
    ],
    verification: ['未授權、token 過期或用途不符、檔頭與副檔名不符的上傳或下載被拒絕', '檔案服務確認前附件不可見，確認時大小不符被拒絕', '附件遵守所屬資源的權限與資料範圍（own 範圍只看得到自己上傳的）', '刪除後無法再下載，清理工作會清除逾時上傳與過期檔案', '備份還原後檔案仍可下載'],
    dataModel: [
      { name: 'files', comment: '上傳檔案的 metadata；檔案本體存在檔案服務', tenant: 'required', unique: [['public_id']], columns: [
        idColumn,
        { name: 'public_id', type: 'uuid', comment: '對外識別碼，網址與 token 使用' },
        { name: 'original_name', type: 'string', comment: '原始檔名' },
        { name: 'extension', type: 'string', comment: '副檔名（小寫、不含點）' },
        { name: 'content_type', type: 'string', comment: '下載時的 Content-Type，由副檔名決定' },
        { name: 'size_bytes', type: 'bigint', comment: '檔案大小（位元組）' },
        { name: 'sha256', type: 'string', nullable: true, comment: '內容的 SHA-256；完成前為空' },
        { name: 'storage_key', type: 'string', comment: '檔案服務中的物件 key' },
        { name: 'upload_mode', type: 'string', comment: '上傳方式：single 單次、chunked 分段' },
        { name: 'status', type: 'string', comment: '狀態：uploading 等待確認、ready 可下載' },
        { name: 'completed_at', type: 'datetime', nullable: true, comment: '檔案服務確認存好的時間（UTC）；完成前為空' },
        { name: 'purged_at', type: 'datetime', nullable: true, comment: '物件已從檔案服務清除的時間（UTC）；未清除為空' },
        ...businessAudit,
        { name: 'deleted_at', type: 'datetime', nullable: true, comment: '刪除時間（UTC）；未刪除為空' },
        { name: 'deleted_by', type: 'bigint', nullable: true, comment: '刪除者帳號；未刪除或系統清除時為空' },
      ] },
      { name: 'file_attachments', comment: '檔案與業務資料的關聯', tenant: 'required', unique: [['file_id']], columns: [
        idColumn,
        { name: 'file_id', type: 'bigint', comment: '檔案' },
        { name: 'owner_type', type: 'string', comment: '業務資料類型代號（例如 library、quote）' },
        { name: 'owner_id', type: 'bigint', comment: '業務資料識別碼；沒有對應資料的類型為 0' },
        { name: 'category', type: 'string', nullable: true, comment: '分類代號；沒有分類為空' },
        ...businessAudit,
      ] },
    ] },
  { id: 'chunked-upload', name: '分段上傳', group: 'modules', level: 'optional', status: 'rules_ready', summary: '大型檔案分段上傳，可查詢進度、中斷後續傳，最後合併並確認。', requires: ['controlled-files'], conflicts: [],
    rules: [
      '分段上傳沿用受控附件的授權與完成回呼：API 簽發分段用途的 token（含總大小與每段大小），檔案服務依 token 收段，合併後走與單次上傳相同的檔頭比對、存入與回呼。',
      '協定固定為查詢進度（GET）、送一段（PUT，附 X-Chunk-Sha256）、完成（POST complete）、取消（DELETE）；同一段重送相同內容視為成功，內容不同回衝突，每段大小與總大小都要精確符合。',
      '分段進度存在檔案服務的暫存（manifest），不寫業務資料庫；逾時未完成的分段由檔案服務清除，對應的檔案紀錄由 API 的清理工作作廢。',
      '前端只補送缺少的分段，token 過期時向 API 換發後續傳；同一個檔案重新選擇時自動續傳，完成後清除續傳紀錄。',
    ],
    verification: ['分段上傳、查詢進度、中斷後只補送缺少的分段並完成', '分段雜湊不符、段大小不符、重送不同內容被拒絕', '大型檔案經 nginx 上傳不被大小限制或緩衝擋下'] },
  { id: 'notifications', name: '站內通知', group: 'modules', level: 'optional', status: 'rules_ready', summary: '依收件人權限產生與顯示的站內通知，含已讀未讀、未讀數、通知中心與發送公告。', requires: ['auth-login', 'permissions'], conflicts: [],
    rules: [
      '通知一律由後端的通知服務介面（INotificationSender 或同等介面）產生，其他模組不直接寫通知資料表；每位收件人一筆，內容在產生時依收件人可見的資料組好。',
      '產生時只寫給目前租戶內仍啟用、擁有指定權限（permission_code）且看得到相關資料（resource_type＋resource_id，由該業務類型註冊的可見性決定）的收件人；查詢列表與未讀數時再依收件人「目前」的權限與可見性過濾一次，失去權限後通知不再出現。未註冊的資料類型一律看不到。',
      '每位使用者只看得到寫給自己的通知；標示已讀、全部已讀只影響自己的通知，看不到的通知回 404。同一事件以 dedupe_key 去重，同一位收件人只通知一次。',
      '通知有保留天數（預設 90 天），由背景工作刪除過期通知；列表未讀在前、新的在前。連結只允許以 / 開頭的站內路徑，前端經 appPath 組合對外前綴。',
      '前端以共用的通知鈴鐺與通知頁顯示；沒有即時推送時定期查詢未讀數，勾選即時推送時改由推送觸發並在重新連線後補查。',
    ],
    verification: ['只有符合權限的收件人收到通知，收件人失去權限後看不到相關通知', '已讀、全部已讀與未讀數正確，不能標記別人的通知', '同一去重鍵只通知一次，過期通知會被清除'],
    dataModel: [
      { name: 'notifications', comment: '站內通知；每位收件人一筆', tenant: 'optional', unique: [['user_id', 'dedupe_key']], columns: [
        idColumn,
        { name: 'user_id', type: 'bigint', comment: '收件人帳號' },
        { name: 'type_code', type: 'string', comment: '通知類型代號（例如 announcement）' },
        { name: 'title', type: 'string', comment: '標題' },
        { name: 'body', type: 'string', nullable: true, comment: '內文；只有標題時為空' },
        { name: 'link_path', type: 'string', nullable: true, comment: '點選後前往的站內路徑；沒有連結時為空' },
        { name: 'resource_type', type: 'string', nullable: true, comment: '相關業務資料類型；不關聯時為空' },
        { name: 'resource_id', type: 'bigint', nullable: true, comment: '相關業務資料識別碼；不關聯時為空' },
        { name: 'permission_code', type: 'string', nullable: true, comment: '收件人必須擁有的權限代號；任何登入者可看時為空' },
        { name: 'dedupe_key', type: 'string', nullable: true, comment: '去重鍵：同一收件人同一鍵只通知一次；不去重時為空' },
        { name: 'read_at', type: 'datetime', nullable: true, comment: '標示已讀的時間（UTC）；未讀為空' },
        ...businessAudit,
      ] },
    ] },
  { id: 'realtime', name: '即時推送（SignalR）', group: 'modules', level: 'optional', status: 'rules_ready', summary: '伺服器把事件即時推到線上的使用者（例如新通知），斷線自動重連；勾選站內通知時新通知立即送達。', requires: ['auth-login'], conflicts: [],
    rules: [
      'Hub 掛在同源的 /api/hubs/ 底下，沿用既有的 /api 轉送；前置代理（nginx、IIS、開發代理）必須允許 WebSocket 升級並放寬讀取逾時，子路徑部署不另加路由。IIS 需安裝 WebSocket 通訊協定功能。',
      'Hub 以現有登入的 access token 驗證：WebSocket 無法帶標頭，token 只在 Hub 路徑接受查詢字串（access_token），其他端點仍只認標頭；Hub 路徑不寫存取紀錄，避免 token 出現在紀錄中。token 到期時伺服器主動斷線，前端換發後重新連線。',
      '群組只由伺服器依登入身分決定（user:<帳號>、tenant:<租戶>），Hub 不提供可由瀏覽器呼叫的方法；業務模組透過推送介面（IRealtimePush 或同等介面）送出事件，事件名稱為「資源.動作」，內容只放收件人看得到的資料，推送只是提示，資料以 API 查詢為準。',
      '前端只使用共用的即時連線模組（單一連線、自動重連、重新連線後通知頁面補查），頁面不自行建立連線。部署多個 API 實例時須加 backplane（例如 Redis），否則改為單一實例。',
    ],
    verification: ['未登入或 token 無效不能連線，查詢字串的 token 在其他端點無效', '推送只送到指定使用者與同租戶，其他人收不到', '經 nginx（與子路徑）的 WebSocket 連線正常，斷線後自動重連並補收'] },
  { id: 'public-site', name: '公開網站', group: 'modules', level: 'optional', status: 'rules_ready', summary: '不需登入的對外網站與管理後台並存：公開頁面、SEO 基本設定（meta、sitemap、robots），以及後台管理的最新消息。', requires: ['auth-login', 'permissions'], conflicts: [],
    rules: [
      '公開頁面使用公開版型（PublicLayout），不載入登入狀態、不呼叫需要登入的 API；管理頁面與登入頁維持 noindex，robots.txt 排除 /admin/ 與 /login/。',
      '每個公開頁面提供 title、description、canonical 與 Open Graph；網址由對外網址（PUBLIC_SITE_URL）與對外前綴組成，sitemap.xml 只列公開頁面。沒有設定對外網址時不輸出絕對網址。',
      '公開網站與後台共用同一個 API；只有放在 /api/public/ 底下並明確標示允許匿名的端點對外公開，且只提供讀取與可公開的欄位，其他端點維持必須登入，並以測試列出所有允許匿名的端點。',
      '公開內容由後台維護（例如最新消息），發布狀態與發布時間決定是否公開；內文以純文字顯示，不把使用者輸入當成 HTML。啟用多組織時公開內容屬於租戶，公開網站只顯示設定（PublicSite__TenantId）指定的租戶，未設定時不公開任何內容。',
    ],
    verification: ['未登入可瀏覽公開頁面、sitemap.xml 與 robots.txt，未發布的內容看不到', '管理端點未登入回 401、無權限回 403', '允許匿名的端點只有清單內與 /api/public/ 底下的讀取端點'],
    dataModel: [
      { name: 'news_posts', comment: '公開網站的最新消息', tenant: 'required', unique: [['public_id']], columns: [
        idColumn,
        { name: 'public_id', type: 'uuid', comment: '公開網址使用的識別碼' },
        { name: 'title', type: 'string', comment: '標題' },
        { name: 'summary', type: 'string', nullable: true, comment: '摘要；沒有時為空' },
        { name: 'body', type: 'string', comment: '內文（純文字）' },
        { name: 'is_published', type: 'bool', comment: '是否發布' },
        { name: 'published_at', type: 'datetime', nullable: true, comment: '發布時間（UTC）；未發布為空' },
        ...businessAudit,
        { name: 'deleted_at', type: 'datetime', nullable: true, comment: '刪除時間（UTC）；未刪除為空' },
        { name: 'deleted_by', type: 'bigint', nullable: true, comment: '刪除者帳號；未刪除為空' },
      ] },
    ] },
  { id: 'db-mariadb', name: 'MariaDB', group: 'database', level: 'default', status: 'rules_ready', summary: '預設資料庫：主機上的共用 MariaDB 11.4，EF Core 使用 Pomelo provider。', appliesTo: 'backend', choice: 'database', requires: [], conflicts: ['db-postgresql', 'db-sqlserver'],
    rules: [
      '資料庫為 MariaDB 11.4（EF Core 使用 Pomelo provider）：時間點欄位 DATETIME(6) 存 UTC，資料表與欄位註解以 COMMENT 寫入，字元集 utf8mb4（utf8mb4_unicode_ci，字串比較不分大小寫）。',
      '部署使用主機上的共用 MariaDB（deploy/modules/db-mariadb.conf 的 DB_ENGINE=mariadb，預設 container mariadb、network mariadb-network），每個專案自己的資料庫與帳號；備份為 mariadb-dump 的 .sql.gz。',
    ],
    verification: ['資料庫實作測試（DatabaseDialectTests）通過：時間型別、註解與識別字長度符合 MariaDB', 'Docker 部署後 migration、登入正常；backup.sh 產生 backups/mariadb/*.sql.gz 並能以 restore.sh 還原'] },
  { id: 'db-postgresql', name: 'PostgreSQL', group: 'database', level: 'optional', status: 'rules_ready', summary: '主機上的共用 PostgreSQL 16，EF Core 使用 Npgsql provider；命名、註解與 UTC 規範與 MariaDB 相同。', appliesTo: 'backend', choice: 'database', requires: [], conflicts: ['db-mariadb', 'db-sqlserver'],
    rules: [
      '資料庫為 PostgreSQL 16（EF Core 使用 Npgsql provider）：時間點欄位 timestamp(6) with time zone（timestamptz），寫入的值一律為 UTC；資料表與欄位註解由 migration 產生 COMMENT ON。',
      'PostgreSQL 的字串比較區分大小寫：關鍵字搜尋把欄位與關鍵字都轉小寫再比對（ListQuery.Term 已轉小寫，查詢寫 column.ToLower().Contains(term)）；要不分大小寫的唯一值（例如電子郵件）在寫入前統一轉小寫。',
      '識別字（表名、欄位、索引、外鍵名稱）不超過 63 字元；不使用 PostgreSQL 專屬的型別與運算子（陣列、jsonb 運算子、序列函式），JSON 仍以字串保存。',
      '部署使用主機上的共用 PostgreSQL（deploy/modules/db-postgresql.conf 的 DB_ENGINE=postgresql，預設 container postgres、network postgres-network），每個專案自己的資料庫與擁有者帳號；備份為 pg_dump 的 .sql.gz。',
    ],
    verification: ['資料庫實作測試（DatabaseDialectTests）通過：時間型別、註解與識別字長度符合 PostgreSQL', 'Docker 部署後 migration、登入與不分大小寫的搜尋正常；backup.sh 產生 backups/postgresql/*.sql.gz 並能以 restore.sh 還原'] },
  { id: 'db-sqlserver', name: 'SQL Server', group: 'database', level: 'optional', status: 'rules_ready', summary: '主機上的共用 SQL Server 2022（linux/amd64），EF Core 使用 SqlServer provider；命名、註解與 UTC 規範與 MariaDB 相同。', appliesTo: 'backend', choice: 'database', requires: [], conflicts: ['db-mariadb', 'db-postgresql'],
    rules: [
      '資料庫為 SQL Server 2022（EF Core 使用 SqlServer provider）：時間點欄位 datetime2(6) 存 UTC，字串為 nvarchar；資料表與欄位註解由 migration 以 sp_addextendedproperty（MS_Description）寫入。',
      '有索引或唯一鍵的字串欄位必須設定最大長度（SQL Server 不能替 nvarchar(max) 建索引）；外鍵不可形成多條串聯刪除路徑（multiple cascade paths），遇到時改為 Restrict 並由 Service 處理刪除順序。',
      '共用 SQL Server 只有 linux/amd64 映像：部署主機須為 x86_64，Apple Silicon 開發機以 Docker 的 Rosetta 模擬執行；sa 密碼須符合 SQL Server 複雜度（8 字以上，大寫、小寫、數字、符號至少三種）。',
      '部署使用主機上的共用 SQL Server（deploy/modules/db-sqlserver.conf 的 DB_ENGINE=sqlserver，預設 container sqlserver、network sqlserver-network），每個專案自己的資料庫與登入帳號；備份為 BACKUP DATABASE 的 .bak.gz。',
    ],
    verification: ['資料庫實作測試（DatabaseDialectTests）通過：時間型別、註解、識別字長度與有索引的字串長度符合 SQL Server', 'Docker 部署（amd64）後 migration、登入正常；backup.sh 產生 backups/sqlserver/*.bak.gz 並能以 restore.sh 還原'] },
  { id: 'topology-single', name: '單站 Docker 部署', group: 'topology', level: 'default', status: 'rules_ready', summary: '一支部署指令、三個環境；web（nginx）提供前端並以同源 /api 轉給 API，資料庫用主機上的共用資料庫（依建案時選的種類）。', requires: [], conflicts: ['topology-multisite'],
    rules: [
      '部署機制統一放 deploy/：deploy、dc、compose-lib、backup、restore、ensure-shared-db、repair-after-wakeup 各有 .sh 與 .ps1 兩版且參數相同，是藍圖固定檔；專案差異放 deploy/deploy.conf（不含秘密），環境差異放 deploy/.env.development|demo|production（不進版控，附 .example 範本）。一切操作經這些腳本，不直接下 docker compose。',
      '各應用以獨立 Dockerfile 分離建置與執行階段，容器以非 root 執行；瀏覽器經 web 容器的 nginx 以同源路徑呼叫 API，API 不對外開 port。前置代理只信任 TRUSTED_PROXY_CIDR 帶來的 X-Forwarded-For。',
      '資料庫使用主機上的共用資料庫（MariaDB、PostgreSQL 或 SQL Server，由建案時選的資料庫決定）：ensure-shared-db 以管理者帳號建立本專案自己的資料庫與帳號（名稱由專案代號展開），帳號只授權本專案的資料庫；不寫死其他專案的網路、port、container 或資料庫名稱。schema 變更以 --migrate 用一次性容器套用，全新資料庫用 --bootstrap 建立第一個管理員。',
      '備份只處理本專案的資料庫與 deploy.conf 列出的 volume，還原前要求確認並在失敗時把服務啟動回來；新增服務、volume 或環境變數時同步更新 compose、三個環境範本與 DEPLOY-FLOW.md。',
    ],
    verification: ['deploy --environment=development 可建置、啟動並等到健康檢查回報資料庫正常', 'backup 產生備份，restore 還原後服務恢復', 'studio check 的部署檢查通過（腳本成對、範本沒有真正的秘密）'] },
  { id: 'deployment-base-path', name: '同網域子路徑部署', group: 'topology', level: 'optional', status: 'rules_ready', summary: '本機與正式環境預設從 / 進入，demo 可掛在 /專案代號/ 下，共用網域即可部署。', requires: [], conflicts: [],
    rules: [
      '以各環境的 OUTER_BASE_PATH 統一設定對外掛載點：空字串表示根目錄，供本機開發及正式環境預設使用；共用網域的 demo 可填 /project-name。前綴須以 / 開頭，由小寫英數、連字號或底線組成非空路徑段，不接受尾斜線或完整網址。使用範例環境檔與部署文件說明如何切換及何時需要重建前端。',
      '前端路由、深層頁面、靜態資源、同源 API、媒體連結及登入登出跳轉，與伺服器產生的對外網址，皆由同一份前綴設定組合。外層前綴與站內路徑（例如 /api 或 /admin）分開，對外網址只加一次前綴。',
      '子路徑模式由外層反向代理精確匹配專案路徑段，補上入口的尾斜線，保留查詢字串，轉送時剝除外層前綴一次；內部服務沿用原有路由。代理規則與前端建置、伺服器的對外設定使用同一值。根目錄模式直接轉送，不啟用子路徑改寫。',
      '如使用登入 cookie，名稱按專案區分，Path 涵蓋該專案需要 cookie 的對外路徑，設定、換發與刪除使用一致的 Path。若使用瀏覽器儲存，鍵名也按專案區分，避免與共用網域的其他專案互相覆蓋。',
    ],
    verification: ['用本機反向代理驗證根目錄及子路徑兩種模式，檢查首頁、深層頁面直接開啟與重新整理、靜態資源及 API 均可使用', '子路徑入口補斜線後保留查詢字串，相似前綴與未掛載路徑不會誤送到本專案', '若有登入或檔案模組，兩種模式皆驗證登入、換發、登出與下載連結使用正確對外路徑'] },
  { id: 'topology-multisite', name: '多站單一入口／IIS', group: 'topology', level: 'optional', status: 'rules_ready', summary: '多個專案共用一個網域，由 IIS（或其他前置代理）依路徑前綴轉送到各專案的 port。', requires: ['deployment-base-path'], conflicts: ['topology-single'],
    rules: [
      '每個專案在入口主機上有自己的路徑前綴（/專案代號，等於 OUTER_BASE_PATH）與自己的 WEB_PORT；IIS 以 deploy/iis/web.config 的 URL Rewrite 把前綴剝除後轉給 Docker 主機的 WEB_PORT，並改寫回應的 Location，不在 IIS 上放任何應用程式檔。',
      'Docker 主機與入口主機不同台時，WEB_BIND 開放給內網，TRUSTED_PROXY_CIDR 只填入口主機的 IP（/32），登入限流與稽核才拿得到使用者的真實 IP；只能用 http 存取時明確設定 REFRESH_COOKIE_SECURE=false 並在交付文件寫明。',
      '部署文件列出入口設定步驟、各站前綴與 port 對照，以及回退方式（改回上一版映像標籤）。',
    ],
    verification: ['以本機 dev-proxy 模擬入口，專案在路徑前綴下可載入首頁、深層頁面、靜態資源與 API，登入換發後不被登出', 'web.config 的別名與 port 與 deploy/.env.<環境> 一致'] },
  { id: 'offline-delivery', name: '離線交付', group: 'delivery', level: 'optional', status: 'rules_ready', summary: '開發機打包 linux/amd64 映像成單一 tar.gz，目標機不必連網也不必裝 SDK，以 deploy --offline 載入並啟動。', requires: [], conflicts: [],
    rules: [
      '以 deploy/export-images（.sh／.ps1）在開發機強制建出 linux/amd64 映像（Apple Silicon 也一樣），連同目標機需要的公開映像（deploy.conf 的 BASE_IMAGES）打包成 deploy/dist/<專案代號>-images-<時間>.tar.gz，並逐一驗證架構。',
      '打包時的映像標籤與路徑前綴取自目標環境的 deploy/.env.<環境>，目標機以 deploy --environment=<環境> --offline 載入；交付內容是專案原始碼（不含 .git、node_modules、backups、.env）加上這個檔案，不含任何秘密。',
      '每次交付使用新的 IMAGE_TAG；回退時以 --offline --skip-image-load --image-tag=<上一版> 重新啟動，schema 已升級時先還原升級前的備份。',
    ],
    verification: ['export-images 產生 tar.gz，在未連網或刪除映像後以 deploy --offline 載入並通過健康檢查', '交付檔與 tar 內容不含 .env 或真正的秘密'] },
];

/** 相依解析結果，供預覽畫面與建立聊天共用。 */
export interface Resolution {
  /** 最終啟用的能力代號，依目錄順序排列。 */ capabilities: string[];
  /** 因相依而連帶加入的項目與要求它的能力，供畫面顯示原因。 */ added: Array<{ id: string; requiredBy: string }>;
  /** 同時啟用但互斥的成對能力；非空時不可建立。 */ conflicts: Array<{ id: string; with: string }>;
  /** 不在目錄、此範本未提供，或其依賴未提供的代號；非空時不可建立。 */ unavailable: string[];
}

/** 套用範本覆寫後實際提供的能力；目錄標為必要的項目不受覆寫影響。 @param levels 範本覆寫，省略代表沿用目錄。 @returns 不含「不提供」項目的能力清單。 */
export function effectiveCatalog(levels: Record<string, CapabilityLevel> = {}): Capability[] {
  return catalog.map(item => ({ ...item, level: item.level === 'required' ? 'required' as const : levels[item.id] ?? item.level })).filter(item => item.level !== 'off');
}
/** 未指定勾選時的預設組合：必要與預設啟用。 @param levels 範本覆寫。 @returns 能力代號。 */
export function defaultSelection(levels: Record<string, CapabilityLevel> = {}): string[] {
  return effectiveCatalog(levels).filter(item => item.level !== 'optional').map(item => item.id);
}
/** 檢查範本覆寫是否合法，避免存入無法解析的設定。 @param levels 範本覆寫。 @returns 使用者看得懂的問題清單，空陣列代表合法。 */
export function levelProblems(levels: Record<string, CapabilityLevel>): string[] {
  /** 逐項累積問題，一次回報全部。 */
  const problems: string[] = [];
  for (const [id, level] of Object.entries(levels)) {
    const item = catalog.find(row => row.id === id);
    if (!item) problems.push(`找不到能力「${id}」`);
    else if (item.level === 'required' && level !== 'required') problems.push(`「${item.name}」是共同必要規範，不能調整`);
  }
  /** 必要能力的依賴若被設為不提供，建立時必定失敗，所以在儲存範本時就拒絕。 */
  const offered = effectiveCatalog(levels);
  for (const item of offered.filter(row => row.level === 'required')) for (const dependency of item.requires) {
    if (!offered.some(row => row.id === dependency)) problems.push(`「${item.name}」設為必要時，不能把它依賴的「${catalog.find(row => row.id === dependency)?.name ?? dependency}」設為不提供`);
  }
  return problems;
}
/** 由使用者勾選推導最終組合：加入必要項目與連帶依賴，並找出互斥與未提供的項目。 @param input 使用者明確勾選的代號與範本覆寫。 @returns 解析結果。 */
export function resolveSelection({ selected, levels = {}, items }: { selected: string[]; levels?: Record<string, CapabilityLevel>; items?: Capability[] }): Resolution {
  const offered = items ?? effectiveCatalog(levels);
  /** 以代號查找，避免重複線性搜尋。 */
  const byId = new Map(offered.map(item => [item.id, item]));
  /** 使用者勾選但此範本無法提供的代號。 */
  const unavailable = new Set(selected.filter(id => !byId.has(id)));
  /** 必要項目一律啟用，不論使用者是否勾選。 */
  const active = new Set([...offered.filter(item => item.level === 'required').map(item => item.id), ...selected.filter(id => byId.has(id))]);
  const added: Resolution['added'] = [];
  /** 逐一展開依賴；新加入的項目也要再展開，直到沒有新項目。 */
  const queue = [...active];
  for (let index = 0; index < queue.length; index += 1) {
    const item = byId.get(queue[index]);
    if (!item) continue;
    for (const dependency of item.requires) {
      if (!byId.has(dependency)) { unavailable.add(item.id); continue; }
      if (active.has(dependency)) continue;
      active.add(dependency); queue.push(dependency); added.push({ id: dependency, requiredBy: item.id });
    }
  }
  /** 單選群組（例如資料庫種類）都沒有選時，採用群組中預設啟用的項目，避免建出沒有資料庫的專案。 */
  for (const group of new Set(offered.flatMap(item => item.choice ? [item.choice] : []))) {
    const members = offered.filter(item => item.choice === group);
    if (members.some(item => active.has(item.id))) continue;
    const fallback = members.find(item => item.level === 'default' || item.level === 'required') ?? members[0];
    active.add(fallback.id);
  }
  const conflicts: Resolution['conflicts'] = [];
  /** 互斥是雙向宣告，只回報目錄順序在前的一方，避免同一組出現兩次。 */
  for (const item of offered) if (active.has(item.id)) for (const other of item.conflicts) {
    if (active.has(other) && !conflicts.some(pair => pair.id === other && pair.with === item.id)) conflicts.push({ id: item.id, with: other });
  }
  return { capabilities: offered.filter(item => active.has(item.id)).map(item => item.id), added, conflicts, unavailable: [...unavailable] };
}
/**
 * 依藍圖的實際內容調整發布的能力：範本缺少的分層所專屬的能力與藍圖沒有附模組的資料庫種類不提供；藍圖骨架已內建的能力（baseline）一律必要；
 * 骨架或模組已附程式的能力標為可建立；沒有後端的範本不附標準資料表（資料表由搭配的後端專案負責）。
 * @param input 套用範本覆寫後的能力、骨架內建的能力、附程式的模組與範本所含的分層。
 * @returns 調整後的能力，依目錄順序排列。
 */
export function scopeToBlueprint({ items, baseline = [], modules = [], layers = codeLayers }: {
  items: readonly Capability[]; baseline?: readonly string[]; modules?: readonly string[]; layers?: readonly CodeLayer[];
}): Capability[] {
  const backend = layers.includes('backend');
  // 資料庫種類要有藍圖附的程式（provider、部署與本機開發設定）才能選；沒有資料庫模組的藍圖（例如 Node 後端）不提供
  return items.filter(item => (!item.appliesTo || layers.includes(item.appliesTo)) && (item.group !== 'database' || modules.includes(item.id))).map(({ dataModel, ...item }) => ({
    ...item,
    ...(baseline.includes(item.id) ? { level: 'required' as const } : {}),
    ...(baseline.includes(item.id) || modules.includes(item.id) ? { status: 'ready' as const } : {}),
    ...(backend && dataModel ? { dataModel } : {}),
  }));
}
/** 把快照中的代號還原為目錄項目；目錄日後移除的代號會被略過。 @param ids 能力代號。 @returns 依目錄順序的能力。 */
export function capabilitiesById(ids: string[]): Capability[] { return catalog.filter(item => ids.includes(item.id)); }

/** 展開後寫進專案規範的資料表：已套用多組織設定，不再帶 tenant 標記。 */
export type ResolvedDataTable = Omit<DataTable, 'tenant'>;
/** 租戶欄位；多組織啟用時加到屬於租戶的資料表。 @param nullable 平台層資料是否可為空。 @returns 欄位定義。 */
const tenantColumn = (nullable: boolean): DataColumn => ({ name: 'tenant_id', type: 'bigint', ...(nullable ? { nullable: true } : {}), comment: nullable ? '所屬租戶；平台層資料為空' : '所屬租戶' });

/**
 * 依最終啟用的能力展開各能力的標準資料表。啟用多組織時：tenant 為 required 的表直接加上 tenant_id，唯一鍵改成租戶內唯一；
 * tenant 為 optional 的表（例如藍圖已附的 users）改由多組織能力以補欄位方式要求 tenant_id，這樣多組織尚未實作前，既有的表仍能通過檢查。
 * @param input 能力清單（目錄或發布快照）與最終啟用的代號。
 * @returns 能力代號對應的資料表；沒有標準資料表的能力不列出。
 */
export function resolveDataModel({ items, selected }: { items: Capability[]; selected: string[] }): Map<string, ResolvedDataTable[]> {
  const active = items.filter(item => selected.includes(item.id));
  const multiTenant = selected.includes('multi-tenant');
  /** 由多組織能力補上的可為空 tenant_id，依能力順序收集。 */
  const optionalTenantTables: ResolvedDataTable[] = [];
  const result = new Map<string, ResolvedDataTable[]>();
  for (const item of active) {
    if (!item.dataModel?.length) continue;
    result.set(item.id, item.dataModel.map(({ tenant, ...table }) => {
      if (!multiTenant || !tenant) return table;
      if (tenant === 'optional') {
        optionalTenantTables.push({ name: table.name, comment: `${table.comment}的所屬租戶`, extend: true, columns: [tenantColumn(true)] });
        return table;
      }
      const [first, ...rest] = table.columns;
      /** tenant_id 緊接在 id 之後；沒有 id 欄位的關聯表放在最前面。 */
      const columns = first?.name === 'id' ? [first, tenantColumn(false), ...rest] : [tenantColumn(false), ...table.columns];
      return { ...table, columns, ...(table.unique ? { unique: table.unique.map(keys => ['tenant_id', ...keys]) } : {}) };
    }));
  }
  if (multiTenant && optionalTenantTables.length) result.set('multi-tenant', [...(result.get('multi-tenant') ?? []), ...optionalTenantTables]);
  return result;
}

/** @file 專案範本可勾選的能力目錄與相依解析；純資料與純函式，不讀取設定或資料庫。前端的勾選結果一律由此重新解析，不信任畫面上的停用狀態。 */

/** 目錄版本；能力內容或相依關係改變時遞增，並寫入聊天的選擇快照，讓接手者知道專案採用哪一版規範。 */
export const catalogVersion = '1.2.0';
/** 畫面分組：共同規範、產品模組、入口拓撲、交付方式。拓撲與交付分開，避免單選群組排除「多站＋離線」這類可行組合。 */
export type CapabilityGroup = 'rules' | 'modules' | 'topology' | 'delivery';
/** 範本對能力的設定：必要不可取消、預設勾選、選配、此範本不提供。 */
export type CapabilityLevel = 'required' | 'default' | 'optional' | 'off';
/** 實際交付程度：規劃中、僅規範就緒、程式範本待驗證、可建立。只有 ready 代表已有通過驗證的可執行模組。 */
export type CapabilityStatus = 'planned' | 'rules_ready' | 'template_pending' | 'ready';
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
  /** 注入開發者指示的規範條文，建立專案時必須遵守。 */ rules: string[];
  /** 交付時要回報結果的驗證項目。 */ verification: string[];
}

/** 能力目錄。順序即畫面與指示的顯示順序；被依賴的項目排在依賴它的項目之前。 */
export const catalog: Capability[] = [
  { id: 'naming-zh', name: '繁體中文與檔案命名', group: 'rules', level: 'required', status: 'rules_ready', summary: '文字用繁體中文、識別字用英文，檔案命名沿用範本慣例。', requires: [], conflicts: [],
    rules: ['介面文字、註解、錯誤訊息、文件與 commit 訊息使用繁體中文；程式識別字、API 路徑、資料表與環境變數保留英文。', '新增檔案與目錄前先比對範本中同類檔案的命名方式並沿用，不自創第二種慣例。'],
    verification: ['抽查新增檔案的命名與範本同類檔案一致'] },
  { id: 'semantic-comments', name: '完整語意註解', group: 'rules', level: 'required', status: 'rules_ready', summary: '檔案、函式、參數、型別欄位、狀態與元件契約都說明用途，方便其他 AI 與同事接手。', requires: [], conflicts: [],
    rules: ['每個檔案以檔頭註解說明負責的功能、所屬流程與安全邊界。', '公開與內部函式都說明用途；有參數或回傳值時補充業務意義、限制與必要的副作用（TS/JS 用 JSDoc，C# 用 XML Doc）。', '型別、interface、DTO、entity 與 enum 逐欄位或逐值說明語意、合法值、單位、關聯，以及可省略或為 null 的條件；資料庫欄位說明同步維護。', '前端狀態（state、ref、computed 等）說明影響的畫面或流程與資料來源；元件的每個 prop 與事件說明由誰提供、觸發時機與 payload 語意。', '內部邏輯只在涉及不明顯的限制、授權、時區、取整、併發或相容處理時補上原因，不逐行翻譯語法；註解不可只重述名稱、捏造業務意義或寫尚未實作的保證。'],
    verification: ['抽查新增的函式、型別欄位、狀態與元件契約都有說明用途的註解'] },
  { id: 'layering-contracts', name: '分層、契約同步與驗證', group: 'rules', level: 'required', status: 'rules_ready', summary: '前後端責任分工、契約與文件同步更新，交付時附驗證結果。', requires: [], conflicts: [],
    rules: ['HTTP 層只處理請求、回應與授權，業務邏輯放在 service，資料存取集中在資料層；頁面私有的元件與服務就近存放，真正跨頁使用才提升到共用區。', 'API、DTO、狀態、migration 或設定變更時，同步更新前端型別與呼叫封裝、契約文件及相關說明。', '列表的搜尋、篩選、排序與分頁由後端處理並回傳總數；所有外部輸入在後端驗證。', '每個新 endpoint 至少有成功與越權或無效輸入兩種測試案例；畫面處理載入、錯誤與空狀態。', '交付時逐項回報驗證結果（通過、失敗、略過及原因），不以頁面可載入或範例數字宣稱完成。'],
    verification: ['型別檢查通過', '建置通過', '測試通過，並列出略過項目與原因'] },
  { id: 'reusable-ui', name: '重複 UI 元件化', group: 'rules', level: 'required', status: 'rules_ready', summary: '重複出現的介面抽成元件，改一處即全站一致，不必逐頁連帶修改。', requires: [], conflicts: [],
    rules: [
      '專案有前端時適用：相同或只差文字、資料的介面結構（按鈕、卡片、表單欄位、表格列、徽章、對話框、清單項目等），第二次出現就評估抽成元件，第三次出現必須抽成元件，不可複製貼上再修改。',
      '同類介面的外觀差異以 props 或 variant 表達（例如 variant、size、tone），不複製一份元件再改樣式；顏色、間距、字級等設計值集中在一處定義，不在各元件寫死。',
      '抽出元件後，所有既有使用處都改用該元件，不留下舊的複製版本；同一份資料重複渲染時用陣列與 map，不逐項手寫。',
      '修改共用元件前先搜尋所有使用處，評估影響並一併驗證；需要只影響單一處的差異時新增 prop，不在共用元件內判斷呼叫端身分。',
      '只出現一次、或只是外觀碰巧相似但業務意義不同的介面不預先抽象。元件存放位置依分層規範：單一頁面私有的就近存放，跨頁使用才放共用元件區。',
    ],
    verification: ['交付時列出新增或修改的共用元件及其使用處', '藍圖驗收的「重複 UI」檢查沒有未處理項目，或已說明保留原因'] },
  { id: 'auth-login', name: '帳號登入', group: 'modules', level: 'default', status: 'rules_ready', summary: '帳號密碼登入、可輪替與撤銷的 refresh token、登入狀態失效。', requires: [], conflicts: [],
    rules: ['access token 短效；refresh token 存於 HttpOnly cookie，伺服器只保存雜湊，可輪替、可撤銷，並處理舊 token 重用。token 時效依產品需求設定。', '帳號停用、密碼或授權異動時遞增授權版本，使舊登入失效並更新相關快取；長連線與背景工作要有自己的重新驗證或斷線策略。', '拒絕回應採一致策略，區分需要登入與缺少權限；不洩漏不可見資料是否存在，也不記錄密碼與完整 token。'],
    verification: ['登入、換發、登出與帳號停用後舊 token 失效的 API 測試'] },
  { id: 'audit-log', name: '稽核紀錄', group: 'modules', level: 'optional', status: 'rules_ready', summary: '帳號、授權與關鍵業務異動可追溯。', requires: ['auth-login'], conflicts: [],
    rules: ['帳號與授權異動寫入稽核紀錄，包含操作者、目標、時間與必要的變更前後內容；有租戶時一併記錄租戶。', '稽核紀錄不含密碼、完整 token 或其他秘密。'],
    verification: ['授權異動後可查到對應稽核紀錄'] },
  { id: 'permissions', name: '角色權限與資料範圍', group: 'modules', level: 'default', status: 'rules_ready', summary: '採報價系統模式：角色、個人加權／禁止與期限、功能權限與資料範圍分離。', requires: ['auth-login', 'audit-log'], conflicts: [],
    rules: ['每個受保護操作依序通過：身分有效、租戶範圍正確、功能權限允許、資料範圍允許、業務條件允許；未授權的功能預設拒絕。', '權限目錄以「資源 × 操作（read、create、update、delete）× 子功能」表達並集中管理，各畫面不可自行發明權限代號。', '有效權限 =（（角色授權 ∪ 個人加權）− 個人禁止）∩ 租戶權限上限；個人禁止優先，加權與禁止支援有效期限，只計算目前有效的設定。', '資料範圍（own、department、department_tree、tenant）與功能權限分開計算；每類資源在共用的存取服務中明確定義 own 與寫入條件，子資源從業務根物件繼承可見性但仍需自身操作權限。', '列表、明細、搜尋、匯出、統計、通知與附件套用同一套資料範圍；敏感欄位在 API 回應中限制，不只在畫面隱藏。', '授予者不得給出自己沒有的功能權限或超過自身的資料範圍；角色新增、修改與指派都要檢查，不能藉由改自己的角色或部門提權。', 'API 是最終授權來源；前端選單、路由清單與按鈕控制只改善操作體驗。管理介面提供角色權限矩陣、個人加權／禁止與合併後有效權限預覽。', '角色名稱、業務資源與委派策略由新產品定義，不沿用報價系統的業務、會計等角色；seeder 可重複執行且不補回管理者已收回的授權。'],
    verification: ['直接呼叫 API 的結果與功能權限一致，隱藏按鈕以外的路徑無法繞過', '個人禁止壓過角色與個人加權，臨時授權到期後失效', '管理者無法透過角色指派或資料範圍修改自行提權', 'seeder 重複執行不覆蓋自訂設定'] },
  { id: 'multi-tenant', name: '多公司／多組織', group: 'modules', level: 'optional', status: 'rules_ready', summary: '多個公司或組織共用系統，資料以租戶隔離並可切換。', requires: ['auth-login', 'permissions'], conflicts: [],
    rules: ['租戶身分只來自已驗證的登入上下文；URL、query 與 body 的 ID 只是操作目標，不能單獨作為授權依據。', '讀取在資料查詢階段套用租戶隔離；新增、修改、刪除檢查歸屬，禁止修改歸屬欄位來跨租戶搬移資料。', '分開平台管理與租戶管理範圍；平台管理能力不自動等同任意租戶業務資料的讀寫權。', '隔離方案（共用資料庫的列範圍，或每租戶獨立資料庫）在建立前向使用者確認並寫入 AGENTS.md，兩種方案不可混用。'],
    verification: ['更換 URL、body 或 query 的目標 ID 仍不能跨租戶讀寫資料'] },
  { id: 'department-tree', name: '部門樹', group: 'modules', level: 'optional', status: 'rules_ready', summary: '樹狀部門結構，供 department 與 department_tree 資料範圍使用。', requires: ['permissions'], conflicts: [],
    rules: ['部門形成樹狀結構並維護上下層關係，供資料範圍查詢使用；沒有部門的帳號，其部門範圍退回 own。', '建立或移動資料時，可選的部門受操作者資料範圍限制，避免把資料建到自己看不到的部門。'],
    verification: ['own、部門、部門樹與全租戶範圍各有一個可見性測試案例'] },
  { id: 'controlled-files', name: '受控附件', group: 'modules', level: 'optional', status: 'rules_ready', summary: '先授權再上傳或下載；檔案本體與資料庫 metadata 分離。', requires: ['auth-login', 'permissions'], conflicts: [],
    rules: ['API 決定授權並簽發限定用途與有效期間的 token；檔案服務只驗證 token、大小與檔頭並計算雜湊，不直接讀取業務資料庫。', '存檔完成後由檔案服務回呼 API，才把附件標示為可用；資料庫只存 metadata 與關聯。', '下載與匯出每次都先檢查當前授權再簽發連結；允許的檔案類型在 API 與檔案服務保持一致。', '儲存介面可切換本機檔案系統或物件儲存，憑證採最小權限帳號，不使用儲存服務的管理者帳號。'],
    verification: ['未授權、token 過期與檔頭不符的上傳或下載被拒絕', '附件遵守所屬資源的資料範圍'] },
  { id: 'chunked-upload', name: '分段上傳', group: 'modules', level: 'optional', status: 'planned', summary: '大型檔案分段、查詢進度、續傳與完成確認。', requires: ['controlled-files'], conflicts: [],
    rules: ['分段協定（分段、狀態、續傳、完成）的 API 與前端契約要一起設計並有測試，不能只在既有單次上傳流程上改文字說明。'],
    verification: ['分段、續傳與完成確認的測試'] },
  { id: 'notifications', name: '站內通知', group: 'modules', level: 'optional', status: 'planned', summary: '依收件人權限產生與顯示的站內通知。', requires: ['auth-login'], conflicts: [],
    rules: ['通知依收件人當時的有效權限與資料範圍產生，查詢時再依目前範圍過濾一次，避免從通知洩漏已不可見的資料。'],
    verification: ['收件人失去可見性後看不到相關通知'] },
  { id: 'public-site', name: '公開網站', group: 'modules', level: 'optional', status: 'planned', summary: '不需登入的對外網站，可與管理後台並存。', requires: [], conflicts: [],
    rules: ['公開網站與管理後台分離路由、內容與建置產物；公開產物不得夾帶管理入口或管理 API 的憑證。'],
    verification: ['公開建置產物中沒有管理頁面與管理路由'] },
  { id: 'topology-single', name: '單站 Docker 部署', group: 'topology', level: 'default', status: 'rules_ready', summary: '單一入口的容器部署，以反向代理維持同源。', requires: [], conflicts: ['topology-multisite'],
    rules: ['各應用以獨立 Dockerfile 分離建置與執行階段；瀏覽器經反向代理以同源路徑呼叫 API 與檔案服務。', '秘密只放 .env 並提供 .env.example；容器以非 root 執行，資料庫帳號與資料依專案隔離，不寫死其他專案的網路、port 或容器名稱。'],
    verification: ['容器可建置並啟動，健康檢查端點有回應'] },
  { id: 'topology-multisite', name: '多站單一入口／IIS', group: 'topology', level: 'optional', status: 'planned', summary: '多個站台共用一個入口，以路徑前綴或 IIS 轉送。', requires: [], conflicts: ['topology-single'],
    rules: ['先向使用者確認入口拓撲、各站路徑前綴與是否經 IIS，再設計路由與靜態資源的基底路徑；附回退步驟與部署檢查表。'],
    verification: ['各站在其路徑前綴下可載入頁面與靜態資源'] },
  { id: 'deployment-base-path', name: '同網域子路徑部署', group: 'topology', level: 'optional', status: 'rules_ready', summary: '本機與正式環境預設從 / 進入，demo 可掛在 /專案代號/ 下，共用網域即可部署。', requires: [], conflicts: [],
    rules: [
      '以各環境的 OUTER_BASE_PATH 統一設定對外掛載點：空字串表示根目錄，供本機開發及正式環境預設使用；共用網域的 demo 可填 /project-name。前綴須以 / 開頭，由小寫英數、連字號或底線組成非空路徑段，不接受尾斜線或完整網址。使用範例環境檔與部署文件說明如何切換及何時需要重建前端。',
      '前端路由、深層頁面、靜態資源、同源 API、媒體連結及登入登出跳轉，與伺服器產生的對外網址，皆由同一份前綴設定組合。外層前綴與站內路徑（例如 /api 或 /admin）分開，對外網址只加一次前綴。',
      '子路徑模式由外層反向代理精確匹配專案路徑段，補上入口的尾斜線，保留查詢字串，轉送時剝除外層前綴一次；內部服務沿用原有路由。代理規則與前端建置、伺服器的對外設定使用同一值。根目錄模式直接轉送，不啟用子路徑改寫。',
      '如使用登入 cookie，名稱按專案區分，Path 涵蓋該專案需要 cookie 的對外路徑，設定、換發與刪除使用一致的 Path。若使用瀏覽器儲存，鍵名也按專案區分，避免與共用網域的其他專案互相覆蓋。',
    ],
    verification: ['用本機反向代理驗證根目錄及子路徑兩種模式，檢查首頁、深層頁面直接開啟與重新整理、靜態資源及 API 均可使用', '子路徑入口補斜線後保留查詢字串，相似前綴與未掛載路徑不會誤送到本專案', '若有登入或檔案模組，兩種模式皆驗證登入、換發、登出與下載連結使用正確對外路徑'] },
  { id: 'offline-delivery', name: '離線交付', group: 'delivery', level: 'optional', status: 'planned', summary: '把映像檔與設定打包，在無法連網的環境部署。', requires: [], conflicts: [],
    rules: ['提供映像檔打包與載入步驟、版本標記與回退方式；交付內容不含 .env 等秘密。'],
    verification: ['依交付文件可在未連網環境載入映像並啟動'] },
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
  const conflicts: Resolution['conflicts'] = [];
  /** 互斥是雙向宣告，只回報目錄順序在前的一方，避免同一組出現兩次。 */
  for (const item of offered) if (active.has(item.id)) for (const other of item.conflicts) {
    if (active.has(other) && !conflicts.some(pair => pair.id === other && pair.with === item.id)) conflicts.push({ id: item.id, with: other });
  }
  return { capabilities: offered.filter(item => active.has(item.id)).map(item => item.id), added, conflicts, unavailable: [...unavailable] };
}
/** 把快照中的代號還原為目錄項目；目錄日後移除的代號會被略過。 @param ids 能力代號。 @returns 依目錄順序的能力。 */
export function capabilitiesById(ids: string[]): Capability[] { return catalog.filter(item => ids.includes(item.id)); }

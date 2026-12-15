/** @file 統一處理本機 API、HttpOnly cookie 與錯誤訊息；前端不接觸 Codex 或資料庫憑證。 */
export interface Usage {
  /** 官方總 token。 */ totalTokens: number;
  /** 輸入 token，包含快取輸入。 */ inputTokens: number;
  /** 輸出 token，包含推理輸出。 */ outputTokens: number;
  /** 已快取輸入 token。 */ cachedInputTokens: number;
  /** 推理輸出 token，為輸出子集合。 */ reasoningOutputTokens: number;
}
export interface Session {
  /** 聊天識別碼。 */ id: string;
  /** 顯示標題。 */ title: string;
  /** 模型代碼。 */ model: string;
  /** 推理強度。 */ effort: string;
  /** 官方累積用量；未回傳時為未知。 */ usage: Usage | null;
  /** 最近更新時間。 */ updatedAt: string;
  /** 由範本建立的新專案聊天；一般聊天為 null。 */ templateId: string | null;
  /** 建立時保存的能力快照；一般聊天與舊範本聊天為 null。 */ selection: { catalogVersion: string; templateVersion: number; capabilities: string[]; /** 建立時指定的存放位置，匯出時預填。 */ destination?: { /** 上層資料夾。 */ parent: string; /** 新資料夾名稱。 */ name: string }; blueprint?: { /** 建案代號。 */ name: string; /** 鎖定版。 */ version: string } } | null;
}
/** 建立專案時可勾選的一項能力，同時描述導入的規範與驗收方式。 */
export interface Capability {
  /** 穩定代號，送回伺服器與寫入專案紀錄。 */ id: string;
  /** 顯示名稱。 */ name: string;
  /** 畫面分組：共同規範、產品模組、資料庫、入口拓撲、交付方式。 */ group: 'rules' | 'modules' | 'database' | 'topology' | 'delivery';
  /** 必要、預設啟用、選配或不提供。 */ level: 'required' | 'default' | 'optional' | 'off';
  /** 實際交付程度；只有 ready 代表已有通過驗證的模組。 */ status: 'planned' | 'rules_ready' | 'template_pending' | 'ready';
  /** 一句話用途說明。 */ summary: string;
  /** 會被連帶啟用的能力代號。 */ requires: string[];
  /** 不可同時啟用的能力代號。 */ conflicts: string[];
  /** 單選群組代號（例如 database）；同群組恰好一項，畫面以單選按鈕呈現。 */ choice?: string;
  /** 建立專案時導入的規範條文。 */ rules: string[];
  /** 交付時要回報的驗證項目。 */ verification: string[];
}
/** 已發布的架構版本或等待發布的來源清單。 */
export interface BlueprintVersion {
  /** 可選用的版本編號。 */ version: string;
  /** 發布時鎖定的能力目錄版本。 */ catalogVersion: string;
  /** 發布時鎖定的範本設定版本。 */ templateVersion: number;
  /** 發布時適用的能力及條文。 */ items: Capability[];
  /** 該版本的預設勾選。 */ defaults: string[];
  /** 防止確認前來源被修改。 */ digest: string;
  /** 預設會建立的標準檔案。 */ files: string[];
  /** 按能力勾選加入的檔案及版本。 */ modules: Record<string, { version: string; files: string[] }>;
  /** 發布預覽時由暫存試建取得的功能範本摘要；已發布版本不含此欄位。 */ recipes?: Array<{ id: string; name: string; description: string }>;
  /** 發布預覽時在沙盒內執行的準備與檢查指令結果；已發布版本不含此欄位。 */ checks?: BlueprintCheck[];
}
/** 發布前試建的單項檢查結果。 */
export interface BlueprintCheck {
  /** 指令代號。 */ id: string;
  /** 顯示名稱。 */ name: string;
  /** passed 通過、failed 失敗、unavailable 執行環境沒有所需程式（未執行）、skipped 未執行。 */ status: 'passed' | 'failed' | 'unavailable' | 'skipped';
  /** 花費時間（毫秒）。 */ durationMs: number;
  /** 未通過時的說明。 */ detail: string;
}
/** studio 規則代號，與 packages/studio-kit 的 RuleId 一致。 */
export type RuleId = 'lock' | 'sync' | 'required' | 'naming' | 'headers' | 'content' | 'boundaries' | 'fixed' | 'tsx-duplicate-ui' | 'vue-duplicate-ui' | 'block-comments' | 'ddl' | 'file-length' | 'deploy';
/** 規範或範本設定的錯誤位置與說明。 */
export interface ConfigIssue {
  /** 出錯的檔案或欄位路徑。 */ path: string;
  /** 使用者看得懂的錯誤說明。 */ message: string;
}
/** studio check 的報告，只列畫面用到的欄位。 */
export interface CheckReport {
  /** 沒有未通過項目且規範設定正確時為 true。 */ ok: boolean;
  /** 規範或 lock 的設定錯誤；非空時不會執行檢查。 */ configErrors: ConfigIssue[];
  /** 規範問題，含已核准的例外。 */
  findings: Array<{ rule: RuleId; path: string; line?: number; message: string; exception?: { reason: string; approvedBy: string }; /** warning 只提醒、不算未通過（例如單檔超過行數上限）。 */ severity?: 'warning' }>;
  /** 無法檢查的檔案及原因，不算失敗。 */ skipped: Array<{ path: string; reason: string }>;
  /** 已無對應問題而應移除的例外。 */ staleExceptions: Array<{ rule: RuleId; path: string }>;
  /** 補充說明，例如略過了哪項檢查。 */ notes: string[];
  /** 因缺少條件而沒有執行的規則；顯示「未執行」，不能當成通過。 */ skippedRules: RuleId[];
  /** 規範沒有設定、本來就不適用的選配規則；畫面不列出。舊版 studio 的報告沒有此欄位。 */ inactiveRules?: RuleId[];
  /** 統計數字：檢查檔案數、未通過、已核准例外、警告（舊版 studio 沒有此欄位）、略過及未支援依賴檢查的數量。 */
  summary: { files: number; failed: number; excepted: number; warnings?: number; skipped: number; unsupportedImports: number };
}
/** 功能範本的單一參數宣告，由專案的 .studio 定義。 */
export interface RecipeParam {
  /** 欄位型別，決定畫面使用文字框、下拉或核取方塊。 */ type: 'string' | 'enum' | 'boolean';
  /** 欄位用途說明。 */ description: string;
  /** 預設值；字串型別沒有預設值代表必填。 */ default?: string | boolean;
  /** enum 型別的可選值。 */ values?: string[];
  /** string 型別的格式（正規表示式），只作為提示，是否合法由 studio 判定。 */ pattern?: string;
}
/** 專案內可用的功能範本。 */
export interface RecipeEntry {
  /** 範本代號，送回伺服器指定要展開哪個範本。 */ id: string;
  /** 顯示名稱。 */ name: string;
  /** 範本用途說明。 */ description: string;
  /** 參數宣告，鍵為參數名稱。 */ params: Record<string, RecipeParam>;
}
/** studio new 的預覽或套用報告。 */
export interface NewReport {
  /** 將新增的檔案。 */ create: string[];
  /** 將在既有檔案插入的程式碼。 */ modify: Array<{ path: string; marker: string; text: string }>;
  /** 內容已存在而略過的插入。 */ skipped: Array<{ path: string; marker: string; reason: string }>;
  /** 需要手動處理的插入。 */ manual: Array<{ path: string; marker: string; text: string; reason: string }>;
  /** 已存在、不會覆蓋的檔案；非空時不能套用。 */ conflicts: string[];
  /** 是否已寫入工作區。 */ applied: boolean;
  /** 寫入後的規範檢查；預覽時為 null。 */ check: CheckReport | null;
  /** 後續提示。 */ next: string[];
  /** 範本、參數或寫入錯誤；非空時不能套用。 */ errors: ConfigIssue[];
}
/** 功能骨架預覽或套用的回應。 */
export interface FeatureResult {
  /** 預覽或套用報告。 */ report: NewReport;
  /** 綁定預覽內容，確認時回傳以防清單在確認前被改變。 */ digest: string;
}
/** 藍圖版本落後、可以升級的專案。 */
export interface OutdatedProject {
  /** 專案所屬聊天的識別碼。 */ sessionId: string;
  /** 聊天標題。 */ title: string;
  /** 建立專案的範本識別碼。 */ templateId: string;
  /** 範本名稱；範本已被刪除時為空字串。 */ templateName: string;
  /** 專案目前鎖定的藍圖版本。 */ current: string;
  /** 範本最新的已發布版本。 */ latest: string;
}
/** studio upgrade 報告中的單一檔案變更。 */
export interface UpgradeFileChange {
  /** 專案相對路徑。 */ path: string;
  /** 新增、更新或移除。 */ action: 'create' | 'update' | 'remove';
  /** 種類：studio 工具、規範、功能範本、規範鎖定、AI 規則同步目標或藍圖固定檔。 */ kind: 'studio' | 'conventions' | 'recipe' | 'lock' | 'sync' | 'fixed';
  /** 新內容的雜湊；移除與規範鎖定（含時間戳記）為 null。 */ sha256: string | null;
}
/** studio upgrade 的報告，只列畫面用到的欄位。 */
export interface UpgradeReport {
  /** 專案目前的規範名稱與版本；讀不到時為 null。 */ from: { name: string; version: string } | null;
  /** 來源規範名稱與版本；尚未讀到來源時為 null。 */ to: { name: string; version: string } | null;
  /** 專案現有與執行中 studio.mjs 的版本；現有的不是打包檔案或不存在時 from 為 null。 */ studio: { from: string | null; to: string };
  /** 所有檔案變更，依路徑排序；要移除的範本也列在這裡。 */ files: UpgradeFileChange[];
  /** 規範欄位的處理結果。 */
  rules: {
    /** 內容改變的規範欄位。 */ changed: string[];
    /** 開發準則取自來源或保留專案。 */ guidelines: 'source' | 'project';
    /** 專案保留的設定，列出讓負責人在確認前審查。 */
    preserved: { exceptions: Array<{ rule: RuleId; path: string; approvedBy: string }>; variables: string[]; ignore: string[] };
    /** 由來源補上的變數鍵。 */ addedVariables: string[];
  };
  /** AI 規則同步目標的狀態；規範沒有 sync 時為空陣列。 */
  sync: Array<{ target: string; path: string; status: 'create' | 'update' | 'unchanged' | 'manual' | 'skipped'; reason?: string }>;
  /** 來源 .studio 內未使用的項目。 */ ignored: Array<{ path: string; reason: string }>;
  /** 補充說明，例如新增固定檔的鎖定方式與來源沒有範本時的移除提醒。 */ notes: string[];
  /** 是否已寫入；預覽時為 false。 */ applied: boolean;
  /** 寫入後的規範檢查；預覽時為 null。 */ check: CheckReport | null;
  /** 拒絕、寫入或寫入後步驟的錯誤；非空時不能套用。 */ errors: ConfigIssue[];
}
/** 藍圖升級預覽或套用的回應。 */
export interface UpgradeResult {
  /** studio upgrade 報告。 */ report: UpgradeReport;
  /** 綁定預覽內容，確認時回傳以防清單在確認前被改變。 */ digest: string;
  /** 目標版本連帶新增的能力。 */ addedCapabilities: string[];
  /** 目標版本移除的能力。 */ removedCapabilities: string[];
}
/** 使用者確認前看到的實際寫入計畫。 */
export interface BlueprintPlan {
  /** 綁定畫面所列檔案內容。 */ digest: string;
  /** 將新增的相對路徑。 */ files: string[];
  /** 實際套用的模組版本。 */ modules: Array<{ id: string; version: string }>;
}
/** 某個範本實際提供的能力與預設勾選。 */
export interface TemplateCapabilities {
  /** 能力目錄版本。 */ catalogVersion: string;
  /** 範本能力設定的版本。 */ templateVersion: number;
  /** 此範本提供的能力，不含設為不提供的項目。 */ items: Capability[];
  /** 進入畫面時預先勾選的代號。 */ defaults: string[];
}
/** 伺服器的相依解析結果。 */
export interface Resolution {
  /** 最終啟用的代號。 */ capabilities: string[];
  /** 連帶加入的項目與要求它的能力。 */ added: Array<{ id: string; requiredBy: string }>;
  /** 互斥的成對能力；非空時不能建立。 */ conflicts: Array<{ id: string; with: string }>;
  /** 此範本無法提供的代號；非空時不能建立。 */ unavailable: string[];
}
/** 可重複使用的參考專案。 */
export interface Template {
  /** 範本識別碼。 */ id: string;
  /** 顯示名稱。 */ name: string;
  /** 用途說明。 */ description: string;
  /** 主機實際路徑。 */ root: string;
  /** 不參考的相對路徑樣式。 */ excludes: string[];
  /** 對能力目錄的覆寫；未列出的沿用目錄設定。 */ capabilities: Record<string, Capability['level']>;
  /** 能力設定的版本，每次變更遞增。 */ version: number;
}
export interface Message {
  /** 訊息建立時間，用於排列產生的圖片。 */ createdAt: string;
  /** 訊息識別碼。 */ id: string;
  /** user 或 assistant。 */ role: string;
  /** 安全以 Markdown 呈現的文字。 */ text: string;
  /** 附件識別碼。 */ attachments: string[];
}
export interface Job {
  /** 工作識別碼。 */ id: string;
  /** 所屬聊天。 */ sessionId: string;
  /** 原始請求。 */ prompt: string;
  /** 任務狀態。 */ state: string;
  /** 下次執行或額度查詢時間。 */ runAt: string;
  /** 人類可讀進度。 */ detail: string;
  /** 已送出 turn 次數。 */ attempts: number;
}
export interface Execution {
  /** 執行識別碼。 */ id: string;
  /** 原始工作。 */ jobId: string;
  /** 所屬聊天。 */ sessionId: string;
  /** 額度續跑的嘗試序號。 */ attempt: number;
  /** 實際送出時的模型。 */ model: string;
  /** 實際送出時的強度。 */ effort: string;
  /** 官方快照的已記錄增量。 */ usage: Usage | null;
  /** 執行建立時間。 */ createdAt: string;
}
export interface Feature {
  /** 功能識別碼。 */ id: string;
  /** 功能名稱。 */ name: string;
  /** 功能指示。 */ prompt: string;
}
export interface Schedule {
  /** 排程識別碼。 */ id: string;
  /** 聊天識別碼。 */ sessionId: string;
  /** 排程標題。 */ title: string;
  /** 執行內容。 */ prompt: string;
  /** 下次執行時間。 */ nextRunAt: string;
  /** null 為單次，否則週期分鐘。 */ intervalMinutes: number | null;
  /** proposed、active、paused、completed。 */ state: string;
}
export interface ModelOption {
  /** 官方模型代碼。 */ model: string;
  /** 官方顯示名稱。 */ displayName: string;
  /** 預設選項。 */ isDefault: boolean;
  /** 預設推理強度。 */ defaultReasoningEffort: string;
  /** 支援強度。 */ supportedReasoningEfforts: Array<{ reasoningEffort: string }>;
}
export interface Attachment {
  /** 已上傳的附件識別碼。 */ id: string;
  /** 檔案名稱。 */ name: string;
  /** 位元組數。 */ size: number;
}
export interface LimitWindow {
  /** 官方已使用百分比。 */ usedPercent: number;
  /** 視窗分鐘數。 */ windowDurationMins: number;
  /** 恢復 Unix 秒。 */ resetsAt: number | null;
}
export interface LimitBucket {
  /** 額度桶顯示名稱。 */ limitName?: string | null;
  /** 主要額度。 */ primary: LimitWindow | null;
  /** 次要額度。 */ secondary: LimitWindow | null;
}
export interface Account {
  /** runner 是否可連線。 */ connected: boolean;
  /** 官方帳戶資訊，未登入為 null。 */ account: { type: string; email?: string; planType?: string } | null;
  /** 官方額度，無法讀取為 null。 */ limits: { rateLimits?: LimitBucket; rateLimitsByLimitId?: Record<string, LimitBucket> } | null;
}
export interface Detail {
  /** 聊天設定。 */ session: Session;
  /** 持久訊息。 */ messages: Message[];
  /** 此聊天持久任務。 */ jobs: Job[];
}
/** 以相同來源呼叫 JSON 或 multipart API，並將錯誤交給 UI。 @param path API 路徑。 @param options 請求設定。 @returns 解析結果。 */
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  /** multipart boundary 必須由瀏覽器產生，不能手動指定 Content-Type。 */
  const headers = new Headers(options.headers);
  headers.set('x-workspace-client', 'web');
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  /** 所有認證只使用 HttpOnly cookie。 */
  const response = await fetch('/api' + path, { ...options, credentials: 'same-origin', headers });
  /** 預期錯誤採 JSON，代理服務失敗亦提供可讀訊息。 */
  const data = await response.json().catch(() => ({ message: '伺服器暫時沒有回應' }));
  if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join('；') : data.message ?? `請求失敗 (${response.status})`);
  return data as T;
}
/** 格式化 token 顯示，未知不顯示成零。 @param value token 計數。 @returns 可讀字串。 */
export function tokens(value: number | undefined): string { return value === undefined ? '—' : new Intl.NumberFormat('zh-TW', { notation: 'compact', maximumFractionDigits: 1 }).format(value); }
/** 將 ISO 日期轉為本機時區顯示。 @param value 時間。 @returns 可讀時間。 */
export function date(value: string): string { return new Date(value).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }); }
/** 任務狀態提供一致的中文顯示。 */
export const stateNames: Record<string, string> = { queued: '等待執行', dispatching: '準備中', running: '執行中', waiting_quota: '等待額度', completed: '已完成', failed: '執行失敗', cancelled: '已取消', needs_review: '待檢查', proposed: '待確認', active: '已啟用', paused: '已暫停' };

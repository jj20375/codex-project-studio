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
  /** 建立時保存的能力快照；一般聊天與舊範本聊天為 null。 */ selection: { catalogVersion: string; templateVersion: number; capabilities: string[]; blueprint?: { /** 建案代號。 */ name: string; /** 鎖定版。 */ version: string } } | null;
}
/** 建立專案時可勾選的一項能力，同時描述導入的規範與驗收方式。 */
export interface Capability {
  /** 穩定代號，送回伺服器與寫入專案紀錄。 */ id: string;
  /** 顯示名稱。 */ name: string;
  /** 畫面分組：共同規範、產品模組、入口拓撲、交付方式。 */ group: 'rules' | 'modules' | 'topology' | 'delivery';
  /** 必要、預設啟用、選配或不提供。 */ level: 'required' | 'default' | 'optional' | 'off';
  /** 實際交付程度；只有 ready 代表已有通過驗證的模組。 */ status: 'planned' | 'rules_ready' | 'template_pending' | 'ready';
  /** 一句話用途說明。 */ summary: string;
  /** 會被連帶啟用的能力代號。 */ requires: string[];
  /** 不可同時啟用的能力代號。 */ conflicts: string[];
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
  /** 專案可用的功能產生器。 */ generators: Array<{ id: string; label: string; sources: string[] }>;
  /** 團隊核准的例外及其範圍。 */ exceptions: Array<{ rule: string; path: string; reason: string; approvedBy: string }>;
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

/** @file 即時推送的共用連線（即時推送能力）：整個頁面只有一條 SignalR 連線，以記憶體中的 access token 驗證（快到期時先換發），斷線自動重連，重新連上後通知各元件補查錯過的資料。頁面與元件不自行建立連線，一律經過這裡或 useRealtime。 */
import { HubConnectionBuilder, HubConnectionState, LogLevel, type HubConnection } from '@microsoft/signalr';
import { apiUrl } from '@/shared/api/apiBase';
import { getAccessToken, refreshSession } from '@/shared/session/sessionStore';

/** 連線狀態：未連線、連線中、已連線、斷線重連中。 */
export type RealtimeState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

/** Hub 在後端的路徑（與 API 同源，沿用 /api 的轉送與對外前綴）。 */
const hubPath = '/api/hubs/app';
/** token 剩不到這麼多毫秒就先換發，避免連線時剛好過期。 */
const refreshMarginMs = 30_000;
/** 重試間隔的上限，毫秒。 */
const maxRetryDelayMs = 30_000;

/** 目前的連線；尚未啟動為 null。 */
let connection: HubConnection | null = null;
/** 目前狀態。 */
let state: RealtimeState = 'disconnected';
/** 呼叫過 stop 或尚未登入時為 true，不再自動重試。 */
let stopped = true;
/** 連續失敗次數，決定下一次重試的間隔。 */
let failures = 0;
/** 排定中的重試。 */
let retryTimer: ReturnType<typeof setTimeout> | null = null;
/** 正在進行的啟動。 */
let starting: Promise<void> | null = null;
/** 事件名稱對應的處理函式。 */
const handlers = new Map<string, Set<(payload: unknown) => void>>();
/** 狀態變化的監聽者。 */
const stateListeners = new Set<(next: RealtimeState) => void>();
/** 重新連上後要補查資料的監聽者。 */
const reconnectListeners = new Set<() => void>();

/**
 * 判斷 access token 是否快到期；解析失敗視為快到期，改用換發的新 token。
 * @param token JWT。
 * @returns 快到期時為 true。
 */
function expiresSoon(token: string): boolean {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
    return typeof payload.exp !== 'number' || payload.exp * 1000 - Date.now() < refreshMarginMs;
  } catch {
    return true;
  }
}

/**
 * 取得連線用的 access token；沒有登入時停止連線。
 * @returns 有效的 token。
 * @throws 沒有登入或登入已失效。
 */
async function accessToken(): Promise<string> {
  const token = getAccessToken();
  if (token !== null && !expiresSoon(token)) return token;
  const session = await refreshSession();
  if (session === null) {
    stopped = true;
    throw new Error('尚未登入，不建立即時連線');
  }
  return session.accessToken;
}

/**
 * 更新狀態並通知監聽者。
 * @param next 新狀態。
 */
function setState(next: RealtimeState): void {
  state = next;
  for (const listener of stateListeners) listener(next);
}

/** 通知各元件補查斷線期間錯過的資料。 */
function notifyReconnected(): void {
  for (const listener of reconnectListeners) listener();
}

/**
 * 把收到的事件交給已註冊的處理函式。
 * @param name 事件名稱。
 * @param payload 事件內容。
 */
function dispatch(name: string, payload: unknown): void {
  for (const handler of handlers.get(name) ?? []) handler(payload);
}

/** 依連續失敗次數排定下一次啟動（1、2、4…秒，最多 30 秒）。 */
function scheduleRestart(): void {
  if (stopped || retryTimer !== null) return;
  const delay = Math.min(maxRetryDelayMs, 1000 * 2 ** failures);
  failures += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void connect({ reconnect: true });
  }, delay);
}

/**
 * 建立連線物件：SignalR 自己的自動重連處理短暫斷線，連線完全關閉（例如伺服器因 token 到期而斷線）時由這裡重新啟動。
 * @returns 連線。
 */
function build(): HubConnection {
  const built = new HubConnectionBuilder()
    .withUrl(apiUrl(hubPath), { accessTokenFactory: accessToken })
    .withAutomaticReconnect({ nextRetryDelayInMilliseconds: context => Math.min(maxRetryDelayMs, 1000 * 2 ** context.previousRetryCount) })
    .configureLogging(LogLevel.Warning)
    .build();
  built.onreconnecting(() => setState('reconnecting'));
  built.onreconnected(() => {
    setState('connected');
    notifyReconnected();
  });
  built.onclose(() => {
    setState('disconnected');
    scheduleRestart();
  });
  for (const name of handlers.keys()) built.on(name, (payload: unknown) => dispatch(name, payload));
  return built;
}

/**
 * 啟動連線；重新啟動成功時通知各元件補查。
 * @param input reconnect 為 true 代表這是斷線後的重新啟動。
 */
async function connect({ reconnect }: { reconnect: boolean }): Promise<void> {
  if (stopped) return;
  connection ??= build();
  if (connection.state !== HubConnectionState.Disconnected) return;
  setState(reconnect ? 'reconnecting' : 'connecting');
  try {
    await connection.start();
    failures = 0;
    setState('connected');
    if (reconnect) notifyReconnected();
  } catch {
    setState('disconnected');
    scheduleRestart();
  }
}

/**
 * 開始即時連線；已啟動時不重複建立。
 * @returns 第一次嘗試結束（成功或排定重試）後完成。
 */
export function startRealtime(): Promise<void> {
  stopped = false;
  starting ??= connect({ reconnect: false }).finally(() => {
    starting = null;
  });
  return starting;
}

/** 停止即時連線（例如登出前）。 */
export async function stopRealtime(): Promise<void> {
  stopped = true;
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
  await connection?.stop();
}

/**
 * 註冊事件處理函式。
 * @param input 事件名稱（「資源.動作」，例如 notification.created）與處理函式。
 * @returns 取消註冊的函式。
 */
export function onRealtimeEvent({ name, handler }: { name: string; handler: (payload: unknown) => void }): () => void {
  let set = handlers.get(name);
  if (set === undefined) {
    set = new Set();
    handlers.set(name, set);
    connection?.on(name, (payload: unknown) => dispatch(name, payload));
  }
  set.add(handler);
  return () => set.delete(handler);
}

/**
 * 註冊「重新連上」的處理函式，用來補查斷線期間錯過的資料。
 * @param handler 處理函式。
 * @returns 取消註冊的函式。
 */
export function onRealtimeReconnected(handler: () => void): () => void {
  reconnectListeners.add(handler);
  return () => reconnectListeners.delete(handler);
}

/**
 * 註冊狀態變化的處理函式。
 * @param handler 處理函式。
 * @returns 取消註冊的函式。
 */
export function onRealtimeState(handler: (next: RealtimeState) => void): () => void {
  stateListeners.add(handler);
  return () => stateListeners.delete(handler);
}

/**
 * 目前的連線狀態。
 * @returns 狀態。
 */
export function realtimeState(): RealtimeState {
  return state;
}

// 網路恢復時不必等到下一次重試
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (stopped || state === 'connected' || retryTimer === null) return;
    clearTimeout(retryTimer);
    retryTimer = null;
    void connect({ reconnect: true });
  });
}

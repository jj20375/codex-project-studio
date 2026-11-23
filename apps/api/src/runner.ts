/** @file 控制 API 與獨立 runner 的內部橋接，管理 RPC 時限與可重新連線的事件串流。 */
import { config } from './config';
/** 一般 runner 方法的逾時（毫秒）。 */
const defaultTimeoutMs = 65_000;
/** 各專案方法的逾時（毫秒）：必須大於 runner 內部步驟逾時的總和，否則 API 先放棄、釋放鎖與刪除 session，runner 卻仍在寫入。
 * runner/createProject、runner/verifyBlueprint：git init 30 秒 + lock、sync、check 各 120 秒 = 390 秒，另加範本檢查（≤ 60 秒）並留餘裕，取 480 秒。
 * runner/projectNew：new --list 60 秒 + 預覽 60 秒 + 套用（--yes）120 秒 = 240 秒，加餘裕取 300 秒。
 * 其餘方法維持 65 秒（含 runner/projectCheck、runner/projectRecipes，各為單次 studio 執行，上限 60 秒）。 */
const methodTimeoutMs: Readonly<Record<string, number>> = {
  'runner/createProject': 480_000,
  'runner/verifyBlueprint': 480_000,
  'runner/projectNew': 300_000,
};
/** 需要把網路、逾時與解析失敗轉成固定繁中訊息的專案方法。 */
const projectMethods: ReadonlySet<string> = new Set(['runner/createProject', 'runner/verifyBlueprint', 'runner/projectNew', 'runner/projectCheck', 'runner/projectRecipes']);
/** 逾時後操作可能仍在 runner 內完成（會寫入專案）的方法，訊息要提醒使用者驗收確認。 */
const writingMethods: ReadonlySet<string> = new Set(['runner/createProject', 'runner/projectNew']);

/** 取得方法的逾時時間，供呼叫與測試共用同一份對照。 @param method runner 方法名稱。 @returns 毫秒。 */
export function rpcTimeoutMs(method: string): number {
  return methodTimeoutMs[method] ?? defaultTimeoutMs;
}

/** 判斷錯誤是否為逾時或中止（fetch 與讀取回應內文都可能發生）。 @param error 捕捉到的錯誤。 @returns 是否為逾時或中止。 */
function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

/** 專案方法的固定錯誤訊息，不含 fetch、JSON 或內部細節。 @param input 方法與失敗種類。 @returns 可直接顯示給使用者的錯誤。 */
function projectFailure({ method, kind }: { method: string; kind: 'timeout' | 'unreachable' | 'invalid' }): Error {
  if (kind === 'timeout') return new Error(writingMethods.has(method) ? '執行器處理逾時，操作可能仍在背景完成，請稍後執行架構驗收確認專案狀態' : '執行器處理逾時，請稍後再試');
  return new Error(kind === 'unreachable' ? 'Codex 執行器無法連線' : '執行器回應異常');
}

/** 所有 runner 回應必須經呼叫端的協定型別消費；專案方法的連線、逾時與格式錯誤轉為固定訊息，runner 提供的安全訊息（message）原樣通過。 @param request 內部方法與參數。 @returns RPC result。 */
export async function rpc<T = Record<string, unknown>>(request: { method: string; params?: unknown }): Promise<T> {
  /** 只有專案方法改寫失敗訊息；其他方法維持原行為。 */
  const project = projectMethods.has(request.method);
  /** 不將共享金鑰傳到瀏覽器。 */
  const send = () => fetch(config.RUNNER_URL + (request.method === 'runner/localFile' ? '/local-file' : '/rpc'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-runner-secret': config.RUNNER_SECRET }, body: JSON.stringify(request), signal: AbortSignal.timeout(rpcTimeoutMs(request.method)) });
  /** runner 只會回傳協定結果或安全的錯誤訊息。 */
  let response: Response;
  let data: T & { message?: string };
  if (!project) {
    response = await send();
    data = await response.json() as T & { message?: string };
  } else {
    try { response = await send(); }
    catch (error) { throw projectFailure({ method: request.method, kind: isTimeout(error) ? 'timeout' : 'unreachable' }); }
    try { data = await response.json() as T & { message?: string }; }
    catch (error) { throw projectFailure({ method: request.method, kind: isTimeout(error) ? 'timeout' : 'invalid' }); }
  }
  if (!response.ok) throw new Error(data.message ?? 'Codex 執行器無法連線');
  return data;
}
/** 訂閱 runner 的原生事件；中斷會交由上層延遲重連。 @param input 事件處理與取消訊號。 @returns 串流完成。 */
export async function subscribe({ onEvent, signal }: { onEvent: (event: Record<string, unknown>) => Promise<void>; signal: AbortSignal }) {
  /** 串流不設固定總時限，只受服務生命週期控制。 */
  const response = await fetch(config.RUNNER_URL + '/events', { headers: { 'x-runner-secret': config.RUNNER_SECRET }, signal });
  if (!response.ok || !response.body) throw new Error('Runner event stream unavailable');
  /** 跨 chunk 保留尚未完整的 SSE 行。 */
  let buffer = '';
  /** UTF-8 解碼器保留跨 chunk 的多位元字元。 */
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    /** 每一行都是單一 JSON 事件，不處理伺服器提供的註解心跳。 */
    let newline: number;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      /** 移出一行後保留剩餘片段。 */
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.startsWith('data: ')) await onEvent(JSON.parse(line.slice(6)));
    }
  }
}

/** @file 控制 API 與獨立 runner 的內部橋接，管理 RPC 時限與可重新連線的事件串流。 */
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { config } from './config';
/** 一般 runner 方法的逾時（毫秒）。 */
const defaultTimeoutMs = 65_000;
/** 各專案方法的逾時（毫秒）：必須大於 runner 內部步驟逾時的總和，否則 API 先放棄、釋放鎖與刪除 session，runner 卻仍在寫入。
 * runner/createProject：git init 30 秒 + lock、sync、check 各 120 秒 = 390 秒，另加範本檢查（≤ 60 秒）並留餘裕，取 480 秒。
 * runner/verifyBlueprint：同上 450 秒，再加沙盒內準備與檢查指令的總時限 35 分鐘（apps/runner/src/blueprint-commands.ts 的 commandsBudgetMs），加餘裕取 45 分鐘。
 * runner/projectNew：new --list 60 秒 + 預覽 60 秒 + 套用（--yes）120 秒 = 240 秒，加餘裕取 300 秒。
 * runner/projectUpgrade：預覽 120 秒 + 套用 180 秒（含完整檢查）= 300 秒，加餘裕取 360 秒。
 * 其餘方法維持 65 秒（含 runner/projectCheck、runner/projectRecipes，各為單次 studio 執行，上限 60 秒）。 */
const methodTimeoutMs: Readonly<Record<string, number>> = {
  'runner/createProject': 480_000,
  'runner/verifyBlueprint': 2_700_000,
  'runner/projectNew': 300_000,
  'runner/projectUpgrade': 360_000,
};
/** 長時間方法送出的請求內容，與 fetch 的 init 同形。 */
export interface LongRequestInit {
  /** 請求標頭。 */ headers: Record<string, string>;
  /** JSON 請求內文。 */ body: string;
  /** 唯一的時限：到時中止請求與回應內文，reason 為 TimeoutError。 */ signal: AbortSignal;
}
/** 長時間方法回應的最小形狀，與 fetch 的 Response 相容的部分。 */
export interface LongResponse {
  /** HTTP 狀態碼是否為 2xx。 */ ok: boolean;
  /** 讀完內文並解析 JSON；內文不是 JSON 時丟出 SyntaxError。 */ json(): Promise<unknown>;
}

/** 讀完回應內文；請求被 signal 中止時以其 reason（TimeoutError）失敗。 @param input 回應串流與中止訊號。 @returns UTF-8 文字。 */
function readBody({ response, signal }: { response: NodeJS.ReadableStream; signal: AbortSignal }): Promise<string> {
  return new Promise((resolve, reject) => {
    /** 以 Buffer 收集，最後一次解碼，避免多位元字元被切斷。 */
    const chunks: Buffer[] = [];
    response.on('data', (chunk: Buffer) => chunks.push(chunk));
    response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    response.on('error', error => reject(signal.aborted ? signal.reason : error));
    response.on('close', () => { if (signal.aborted) reject(signal.reason); });
  });
}

/** 以 node:http(s) 送出 POST：Node 內建 fetch（undici）預設 300 秒的標頭與內文逾時無法由呼叫端調整，runner 要等操作完成才回應，所以長時間方法改用不設 HTTP 逾時的 node:http，時限只由 signal 決定。不引入 undici 套件，Node 20 與 24 都能執行。 @param input 位址與請求內容。 @returns 收到標頭即回傳，內文在 json() 時才讀取。 */
function postWithoutHttpTimeout({ url, init }: { url: string; init: LongRequestInit }): Promise<LongResponse> {
  return new Promise((resolve, reject) => {
    /** 依協定選擇用戶端。 */
    const send = url.startsWith('https:') ? httpsRequest : httpRequest;
    /** 內文用 Buffer 計算長度，避免中文被少算。 */
    const payload = Buffer.from(init.body, 'utf8');
    const outgoing = send(url, { method: 'POST', headers: { ...init.headers, 'Content-Length': String(payload.length) }, signal: init.signal }, response => {
      resolve({
        ok: (response.statusCode ?? 0) >= 200 && (response.statusCode ?? 0) < 300,
        json: async () => JSON.parse(await readBody({ response, signal: init.signal })),
      });
    });
    outgoing.on('error', error => reject(init.signal.aborted ? init.signal.reason : error));
    outgoing.end(payload);
  });
}

/** runner 會回報的機器可讀代碼；不在清單內的代碼一律忽略，避免任何回應內容被當成控制訊號。 */
const knownCodes: ReadonlySet<string> = new Set(['stale-digest']);

/** runner 回報的失敗；message 為 runner 的安全訊息（可直接顯示），code 為機器可讀代碼（例如 stale-digest）。 */
export class RunnerError extends Error {
  /** runner 提供的代碼；沒有時為 undefined。 */ readonly code: string | undefined;
  constructor({ message, code }: { message: string; code?: string }) {
    super(message);
    this.name = 'RunnerError';
    this.code = code;
  }
}

/** 傳輸層：長時間方法使用的 POST；測試可替換，避免連線。 */
export const transport: { postLong(input: { url: string; init: LongRequestInit }): Promise<LongResponse> } = { postLong: postWithoutHttpTimeout };

/** 需要把網路、逾時與解析失敗轉成固定繁中訊息的專案方法。 */
const projectMethods: ReadonlySet<string> = new Set(['runner/createProject', 'runner/verifyBlueprint', 'runner/projectNew', 'runner/projectUpgrade', 'runner/projectCheck', 'runner/projectRecipes']);
/** 逾時後操作可能仍在 runner 內完成（會寫入專案）的方法，訊息要提醒使用者驗收確認。 */
const writingMethods: ReadonlySet<string> = new Set(['runner/createProject', 'runner/projectNew', 'runner/projectUpgrade']);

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
  /** 長時間方法的 HTTP 逾時不能沿用 fetch 預設的 300 秒；其餘方法與過去完全相同。 */
  const long = Object.hasOwn(methodTimeoutMs, request.method);
  /** 不將共享金鑰傳到瀏覽器。 */
  const send = (): Promise<LongResponse> => {
    /** 兩種傳輸共用的位址與請求內容。 */
    const url = config.RUNNER_URL + (request.method === 'runner/localFile' ? '/local-file' : '/rpc');
    const init = { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-runner-secret': config.RUNNER_SECRET }, body: JSON.stringify(request), signal: AbortSignal.timeout(rpcTimeoutMs(request.method)) };
    return long ? transport.postLong({ url, init }) : fetch(url, init);
  };
  /** runner 只會回傳協定結果或安全的錯誤訊息。 */
  let response: LongResponse;
  let data: T & { message?: string; code?: unknown };
  if (!project) {
    response = await send();
    data = await response.json() as T & { message?: string; code?: unknown };
  } else {
    try { response = await send(); }
    catch (error) { throw projectFailure({ method: request.method, kind: isTimeout(error) ? 'timeout' : 'unreachable' }); }
    try { data = await response.json() as T & { message?: string; code?: unknown }; }
    catch (error) { throw projectFailure({ method: request.method, kind: isTimeout(error) ? 'timeout' : 'invalid' }); }
  }
  if (!response.ok) throw new RunnerError({ message: data.message ?? 'Codex 執行器無法連線', code: typeof data.code === 'string' && knownCodes.has(data.code) ? data.code : undefined });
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

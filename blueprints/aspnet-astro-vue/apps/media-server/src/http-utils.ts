/** @file HTTP 共用工具：錯誤回應格式（與 API 相同帶 errorCode）、安全標頭、把請求內容寫進暫存檔並同時計算大小、雜湊與檔頭，以及可選路由模組（例如分段上傳）的介面。 */
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, unlink } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { MediaConfig } from './config.ts';
import { signatureBytes } from './file-types.ts';
import type { ObjectStorage } from './storage.ts';

/** 給使用者看的錯誤；errorCode 格式為「資源.原因」，與 API 的 ProblemDetails 一致。 */
export class HttpError extends Error {
  /** HTTP 狀態碼。 */ readonly status: number;
  /** 錯誤代號。 */ readonly errorCode: string;

  /**
   * @param input 狀態碼、錯誤代號與繁中說明。
   */
  constructor({ status, errorCode, message }: { status: number; errorCode: string; message: string }) {
    super(message);
    this.status = status;
    this.errorCode = errorCode;
  }
}

/** 處理請求時共用的服務與狀態。 */
export interface MediaContext {
  /** 設定。 */ config: MediaConfig;
  /** 正式檔案的儲存。 */ storage: ObjectStorage;
  /** 正在處理的檔案 id；同一個檔案同時只能有一個上傳或完成確認在進行，避免重送造成重複存檔。 */ inFlight: Set<string>;
  /** 上傳中檔案的暫存資料夾。 */ tmpDir: string;
}

/** 可選的路由模組（例如分段上傳）；模組檔案存在時由 main.ts 載入，不存在時服務照常啟動。 */
export interface RouteModule {
  /** 模組名稱，記錄在啟動訊息。 */ name: string;
  /**
   * 嘗試處理請求。
   * @param input 請求、回應、已解析的網址與共用狀態。
   * @returns 這個模組處理了就回 true，否則交給下一個路由。
   */
  handle(input: { req: IncomingMessage; res: ServerResponse; url: URL; ctx: MediaContext }): Promise<boolean>;
  /**
   * 定期清理（例如過期的分段）。
   * @param ctx 共用狀態。
   */
  cleanup?(ctx: MediaContext): Promise<void>;
}

/** 所有回應都帶的安全標頭；檔案內容不允許瀏覽器猜類型，也不允許執行腳本。 */
const securityHeaders: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

/**
 * 套用安全標頭。
 * @param res 回應。
 */
export function applySecurityHeaders(res: ServerResponse): void {
  for (const [name, value] of Object.entries(securityHeaders)) res.setHeader(name, value);
}

/**
 * 回應 JSON。
 * @param input 回應、狀態碼與內容。
 */
export function sendJson({ res, status, body }: { res: ServerResponse; status: number; body: unknown }): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

/**
 * 回應錯誤；非 HttpError 的例外只記錄在伺服器，不把內部訊息回給使用者。
 * @param input 回應與例外。
 */
export function sendError({ res, error }: { res: ServerResponse; error: unknown }): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (error instanceof HttpError) {
    sendJson({ res, status: error.status, body: { status: error.status, errorCode: error.errorCode, title: error.message } });
    return;
  }
  console.error('[media-server] 未預期的錯誤', error);
  sendJson({ res, status: 500, body: { status: 500, errorCode: 'media.internal_error', title: '檔案服務發生錯誤，請稍後再試' } });
}

/** 寫入暫存檔的結果。 */
export interface ReceivedBody {
  /** 暫存檔路徑；呼叫端用完要刪除。 */ path: string;
  /** 實際位元組數。 */ size: number;
  /** SHA-256（十六進位小寫）。 */ sha256: string;
  /** 檔頭（最多 4096 位元組），用來比對檔案類型。 */ head: Buffer;
}

/**
 * 把請求內容寫進暫存檔，同時計算大小、雜湊與檔頭；超過上限立刻中斷，不先收完整個檔案。
 * @param input 請求、暫存資料夾、大小上限，以及必須剛好等於的大小（分段上傳的每一段）。
 * @returns 暫存檔資訊。
 */
export async function receiveBody({ req, dir, maxBytes, exactBytes }: { req: IncomingMessage; dir: string; maxBytes: number; exactBytes?: number }): Promise<ReceivedBody> {
  const declared = req.headers['content-length'] === undefined ? null : Number(req.headers['content-length']);
  if (declared !== null && (!Number.isSafeInteger(declared) || declared > maxBytes)) {
    throw new HttpError({ status: 413, errorCode: 'media.too_large', message: '檔案超過允許的大小' });
  }
  if (exactBytes !== undefined && declared !== exactBytes) {
    throw new HttpError({ status: 400, errorCode: 'media.chunk_size_mismatch', message: '分段大小不正確' });
  }
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${randomUUID()}.part`);
  const hash = createHash('sha256');
  const heads: Buffer[] = [];
  let size = 0;
  let headSize = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > maxBytes) {
        callback(new HttpError({ status: 413, errorCode: 'media.too_large', message: '檔案超過允許的大小' }));
        return;
      }
      hash.update(chunk);
      if (headSize < signatureBytes) {
        const part = chunk.subarray(0, signatureBytes - headSize);
        heads.push(part);
        headSize += part.length;
      }
      callback(null, chunk);
    },
  });
  try {
    await pipeline(req, meter, createWriteStream(path, { flags: 'wx' }));
  } catch (error) {
    await unlink(path).catch(() => undefined);
    if (error instanceof HttpError) throw error;
    throw new HttpError({ status: 400, errorCode: 'media.upload_interrupted', message: '上傳中斷，請重新上傳' });
  }
  if (exactBytes !== undefined && size !== exactBytes) {
    await unlink(path).catch(() => undefined);
    throw new HttpError({ status: 400, errorCode: 'media.chunk_size_mismatch', message: '分段大小不正確' });
  }
  return { path, size, sha256: hash.digest('hex'), head: Buffer.concat(heads) };
}

/**
 * 在檔案 id 的鎖內執行；同一個檔案已有工作在進行時回 409。
 * @param input 共用狀態、檔案 id 與工作。
 * @returns 工作的結果。
 */
export async function withFileLock<T>({ ctx, fileId, work }: { ctx: MediaContext; fileId: string; work: () => Promise<T> }): Promise<T> {
  if (ctx.inFlight.has(fileId)) {
    throw new HttpError({ status: 409, errorCode: 'media.upload_in_progress', message: '這個檔案正在上傳或確認中，請稍後再試' });
  }
  ctx.inFlight.add(fileId);
  try {
    return await work();
  } finally {
    ctx.inFlight.delete(fileId);
  }
}

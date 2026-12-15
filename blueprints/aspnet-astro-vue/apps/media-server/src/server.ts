/** @file 檔案服務的路由：單次上傳、下載（支援 Range）、健康檢查，以及只給 API 呼叫的內部清除端點；可選模組（例如分段上傳）先於基本路由處理。對外只經 nginx 的 /media/，/internal/ 不經 nginx 公開。 */
import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { completeUpload } from './completion.ts';
import type { MediaConfig } from './config.ts';
import { allowedFileTypes } from './file-types.ts';
import { applySecurityHeaders, HttpError, receiveBody, sendError, sendJson, withFileLock, type MediaContext, type RouteModule } from './http-utils.ts';
import type { ByteRange, ObjectStorage } from './storage.ts';
import { bearer, isFileId, verifyToken } from './tokens.ts';

/** 可選模組的檔案；勾選對應能力時才會出現在專案裡。 */
const optionalModules = ['./chunked-upload.ts'];

/**
 * 載入存在的可選模組；每個模組檔案預設匯出一個 RouteModule。
 * @returns 已載入的模組。
 */
export async function loadModules(): Promise<RouteModule[]> {
  const modules: RouteModule[] = [];
  for (const path of optionalModules) {
    const url = new URL(path, import.meta.url);
    if (!existsSync(url)) continue;
    const loaded = (await import(url.href)) as { default: RouteModule };
    modules.push(loaded.default);
  }
  return modules;
}

/** 內部端點一次最多清除的物件數。 */
const maxPurgeKeys = 500;
/** 內部端點 JSON 內容的大小上限。 */
const maxInternalBody = 256 * 1024;

/**
 * 解析 Range 標頭（只支援單一範圍）。
 * @param input 標頭值與物件大小。
 * @returns 範圍；沒有標頭時為 undefined，格式不對或超出範圍時為 null。
 */
export function parseRange({ header, size }: { header: string | undefined; size: number }): ByteRange | null | undefined {
  if (!header) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    return suffix > 0 ? { start: Math.max(0, size - suffix), end: size - 1 } : null;
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

/**
 * Content-Disposition 標頭：ASCII 備用檔名加上 RFC 5987 的 UTF-8 檔名，避免中文檔名亂碼與標頭注入。
 * @param input 檔名與是否在瀏覽器內顯示。
 * @returns 標頭值。
 */
export function contentDisposition({ name, inline }: { name: string; inline: boolean }): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\]/g, '_').slice(0, 150) || 'download';
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * 單次上傳：PUT /media/uploads/{fileId}，Authorization: Bearer <上傳 token>，內容為檔案本身。
 * @param input 請求、回應、檔案 id 與共用狀態。
 */
async function handleUpload({ req, res, fileId, ctx }: { req: IncomingMessage; res: ServerResponse; fileId: string; ctx: MediaContext }): Promise<void> {
  const token = verifyToken({ token: bearer(req.headers.authorization), secret: ctx.config.tokenSecret, purposes: ['upload'], fileId });
  if (!token) throw new HttpError({ status: 401, errorCode: 'media.token_invalid', message: '上傳授權無效或已過期，請重新選擇檔案' });
  await withFileLock({
    ctx, fileId,
    work: async () => {
      if ((await ctx.storage.size(token.key)) !== null) {
        throw new HttpError({ status: 409, errorCode: 'media.already_uploaded', message: '這個檔案已經上傳過了' });
      }
      const body = await receiveBody({ req, dir: join(ctx.tmpDir, 'single'), maxBytes: token.size });
      await completeUpload({ ctx, token, body });
      sendJson({ res, status: 201, body: { fileId, sizeBytes: body.size, sha256: body.sha256 } });
    },
  });
}

/**
 * 下載：GET（或 HEAD）/media/files/{fileId}?token=<下載 token>，支援 Range 續傳與影音拖曳。
 * @param input 請求、回應、網址、檔案 id 與共用狀態。
 */
async function handleDownload({ req, res, url, fileId, ctx }: { req: IncomingMessage; res: ServerResponse; url: URL; fileId: string; ctx: MediaContext }): Promise<void> {
  const token = verifyToken({ token: url.searchParams.get('token'), secret: ctx.config.tokenSecret, purposes: ['download'], fileId });
  if (!token) throw new HttpError({ status: 401, errorCode: 'media.token_invalid', message: '下載連結無效或已過期，請重新取得' });
  const size = await ctx.storage.size(token.key);
  if (size === null) throw new HttpError({ status: 404, errorCode: 'media.not_found', message: '找不到這個檔案' });
  const range = parseRange({ header: req.headers.range, size });
  if (range === null) {
    res.writeHead(416, { 'content-range': `bytes */${size}` });
    res.end();
    return;
  }
  const type = Object.hasOwn(allowedFileTypes, token.ext) ? allowedFileTypes[token.ext] : undefined;
  const headers: Record<string, string | number> = {
    'content-type': token.contentType || 'application/octet-stream',
    'content-disposition': contentDisposition({ name: token.name, inline: token.inline && type?.inline === true }),
    'accept-ranges': 'bytes',
    'content-length': range ? range.end - range.start + 1 : size,
    'cache-control': 'private, no-store',
  };
  if (range) headers['content-range'] = `bytes ${range.start}-${range.end}/${size}`;
  if (req.method === 'HEAD') {
    res.writeHead(range ? 206 : 200, headers);
    res.end();
    return;
  }
  const object = await ctx.storage.get({ key: token.key, range });
  if (!object) throw new HttpError({ status: 404, errorCode: 'media.not_found', message: '找不到這個檔案' });
  res.writeHead(range ? 206 : 200, headers);
  await pipeline(object.body, res).catch(() => res.destroy());
}

/**
 * 驗證內部呼叫的秘密（固定時間比對）。
 * @param input 請求與預期的秘密。
 * @returns 是否相符。
 */
function internalAuthorized({ req, secret }: { req: IncomingMessage; secret: string }): boolean {
  const given = Buffer.from(String(req.headers['x-media-callback-secret'] ?? ''));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * 讀取小型 JSON 請求內容。
 * @param req 請求。
 * @returns 解析後的內容。
 */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > maxInternalBody) throw new HttpError({ status: 413, errorCode: 'request.too_large', message: '請求內容過大' });
    parts.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new HttpError({ status: 400, errorCode: 'request.invalid', message: '請求內容不是 JSON' });
  }
}

/**
 * 內部清除：POST /internal/objects/purge，由 API 的清理工作呼叫，刪除已作廢附件與逾時未完成上傳的物件。
 * @param input 請求、回應與共用狀態。
 */
async function handlePurge({ req, res, ctx }: { req: IncomingMessage; res: ServerResponse; ctx: MediaContext }): Promise<void> {
  if (!internalAuthorized({ req, secret: ctx.config.callbackSecret })) throw new HttpError({ status: 401, errorCode: 'media.unauthorized', message: '未授權' });
  const body = await readJson(req) as { keys?: unknown };
  const keys = Array.isArray(body.keys) ? body.keys : null;
  if (!keys || keys.length > maxPurgeKeys || !keys.every(key => typeof key === 'string' && /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(key))) {
    throw new HttpError({ status: 400, errorCode: 'request.invalid', message: `keys 須為 1 到 ${maxPurgeKeys} 個物件 key` });
  }
  for (const key of keys as string[]) await ctx.storage.remove(key);
  sendJson({ res, status: 200, body: { removed: keys.length } });
}

/**
 * 建立 HTTP 伺服器。
 * @param input 設定、儲存與可選模組。
 * @returns 伺服器與共用狀態（尚未開始監聽）。
 */
export function createMediaServer({ config, storage, modules }: { config: MediaConfig; storage: ObjectStorage; modules: readonly RouteModule[] }): { server: Server; ctx: MediaContext } {
  const ctx: MediaContext = { config, storage, inFlight: new Set(), tmpDir: join(config.dataDir, 'tmp') };
  const server = createServer(async (req, res) => {
    applySecurityHeaders(res);
    try {
      const url = new URL(req.url ?? '/', 'http://media.invalid');
      for (const module of modules) {
        if (await module.handle({ req, res, url, ctx })) return;
      }
      const segments = url.pathname.split('/').filter(Boolean);
      if (req.method === 'GET' && url.pathname === '/media/health') {
        sendJson({ res, status: 200, body: { status: 'ok' } });
      } else if (req.method === 'PUT' && segments.length === 3 && segments[0] === 'media' && segments[1] === 'uploads' && isFileId(segments[2]!)) {
        await handleUpload({ req, res, fileId: segments[2]!, ctx });
      } else if ((req.method === 'GET' || req.method === 'HEAD') && segments.length === 3 && segments[0] === 'media' && segments[1] === 'files' && isFileId(segments[2]!)) {
        await handleDownload({ req, res, url, fileId: segments[2]!, ctx });
      } else if (req.method === 'POST' && url.pathname === '/internal/objects/purge') {
        await handlePurge({ req, res, ctx });
      } else {
        throw new HttpError({ status: 404, errorCode: 'request.not_found', message: '找不到這個路徑' });
      }
    } catch (error) {
      sendError({ res, error });
    }
  });
  // 大檔上傳可能很久，不讓 Node 預設的請求逾時中斷；閒置連線仍會被關閉
  server.requestTimeout = 0;
  server.headersTimeout = 60_000;
  return { server, ctx };
}

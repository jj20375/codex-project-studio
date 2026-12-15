/** @file 分段上傳（分段上傳能力的模組檔案）：大型檔案切段上傳、查詢已收到的分段、中斷後續傳、全部到齊後合併並經共同流程存檔與回呼 API。分段狀態存在檔案服務的暫存資料夾（每個檔案一個 manifest.json），不寫資料庫；同一段重送內容相同時視為成功，內容不同時拒絕。 */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { notifyApi, storeUpload } from './completion.ts';
import { signatureBytes } from './file-types.ts';
import { HttpError, receiveBody, sendJson, withFileLock, type MediaContext, type ReceivedBody, type RouteModule } from './http-utils.ts';
import { bearer, isFileId, verifyToken, type FileToken } from './tokens.ts';

/** 一個檔案最多的分段數，避免極小分段塞滿檔案系統。 */
const maxChunks = 10_000;

/** 分段上傳的狀態：uploading 收分段中、stored 已存成正式物件但 API 尚未確認（可重試完成）、completed 已確認。 */
type ChunkedStatus = 'uploading' | 'stored' | 'completed';

/** 存在暫存資料夾的分段上傳紀錄。 */
interface Manifest {
  /** 檔案公開識別碼。 */ fileId: string;
  /** 正式物件 key。 */ key: string;
  /** 宣告的總大小（位元組）。 */ size: number;
  /** 每段大小（位元組）；最後一段可以較小。 */ chunkSize: number;
  /** 分段總數。 */ totalChunks: number;
  /** 狀態。 */ status: ChunkedStatus;
  /** 合併後的 SHA-256；合併前為 null。 */ sha256: string | null;
  /** 最後活動時間（Unix 毫秒），清理逾時的上傳用。 */ updatedAt: number;
}

/**
 * 分段上傳的資料夾。
 * @param input 共用狀態與檔案 id。
 * @returns 絕對路徑。
 */
function sessionDir({ ctx, fileId }: { ctx: MediaContext; fileId: string }): string {
  return join(ctx.tmpDir, 'chunked', fileId);
}

/**
 * 讀取紀錄；不存在時為 null。
 * @param dir 分段資料夾。
 * @returns 紀錄。
 */
async function readManifest(dir: string): Promise<Manifest | null> {
  try {
    return JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Manifest;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * 以「寫暫存再改名」原子寫入紀錄，中途當機不會留下半份 JSON。
 * @param input 分段資料夾與紀錄。
 */
async function writeManifest({ dir, manifest }: { dir: string; manifest: Manifest }): Promise<void> {
  const temp = join(dir, `manifest.${randomUUID()}.tmp`);
  await writeFile(temp, JSON.stringify({ ...manifest, updatedAt: Date.now() }), { flag: 'wx' });
  await rename(temp, join(dir, 'manifest.json'));
}

/**
 * 取得或建立紀錄；token 的大小與分段設定必須與既有紀錄一致。
 * @param input 共用狀態與已驗證的 token。
 * @returns 分段資料夾與紀錄。
 */
async function openSession({ ctx, token }: { ctx: MediaContext; token: FileToken }): Promise<{ dir: string; manifest: Manifest }> {
  const totalChunks = Math.ceil(token.size / token.chunkSize);
  if (token.size <= 0 || token.chunkSize <= 0 || totalChunks > maxChunks) {
    throw new HttpError({ status: 400, errorCode: 'media.chunk_plan_invalid', message: '分段設定不正確' });
  }
  const dir = sessionDir({ ctx, fileId: token.fileId });
  const existing = await readManifest(dir);
  if (existing) {
    if (existing.key !== token.key || existing.size !== token.size || existing.chunkSize !== token.chunkSize) {
      throw new HttpError({ status: 409, errorCode: 'media.chunk_plan_changed', message: '分段設定與先前的上傳不一致，請重新上傳' });
    }
    return { dir, manifest: existing };
  }
  await mkdir(dir, { recursive: true });
  const manifest: Manifest = { fileId: token.fileId, key: token.key, size: token.size, chunkSize: token.chunkSize, totalChunks, status: 'uploading', sha256: null, updatedAt: Date.now() };
  await writeManifest({ dir, manifest });
  return { dir, manifest };
}

/**
 * 已收到的分段編號（由小到大）。
 * @param dir 分段資料夾。
 * @returns 編號。
 */
async function receivedChunks(dir: string): Promise<number[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  return names.map(name => /^(\d+)\.chunk$/.exec(name)?.[1]).filter((value): value is string => value !== undefined).map(Number).sort((left, right) => left - right);
}

/**
 * 第幾段應有的大小。
 * @param input 紀錄與分段編號。
 * @returns 位元組數。
 */
function expectedChunkSize({ manifest, index }: { manifest: Manifest; index: number }): number {
  return index === manifest.totalChunks - 1 ? manifest.size - manifest.chunkSize * index : manifest.chunkSize;
}

/**
 * 依序合併所有分段成一個暫存檔，同時計算大小、雜湊與檔頭。
 * @param input 分段資料夾與紀錄。
 * @returns 合併後的暫存檔資訊。
 */
async function mergeChunks({ dir, manifest }: { dir: string; manifest: Manifest }): Promise<ReceivedBody> {
  const path = join(dir, 'merged.part');
  await unlink(path).catch(() => undefined);
  const hash = createHash('sha256');
  const heads: Buffer[] = [];
  let size = 0;
  let headSize = 0;
  const output = createWriteStream(path, { flags: 'wx' });
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      hash.update(chunk);
      if (headSize < signatureBytes) {
        const part = chunk.subarray(0, signatureBytes - headSize);
        heads.push(part);
        headSize += part.length;
      }
      callback(null, chunk);
    },
  });
  async function* chunks() {
    for (let index = 0; index < manifest.totalChunks; index += 1) {
      yield* createReadStream(join(dir, `${index}.chunk`));
    }
  }
  await pipeline(chunks, meter, output);
  return { path, size, sha256: hash.digest('hex'), head: Buffer.concat(heads) };
}

/**
 * 驗證請求的分段 token。
 * @param input 請求、共用狀態與網址中的檔案 id。
 * @returns token。
 */
function requireToken({ req, ctx, fileId }: { req: IncomingMessage; ctx: MediaContext; fileId: string }): FileToken {
  const token = verifyToken({ token: bearer(req.headers.authorization), secret: ctx.config.tokenSecret, purposes: ['chunked'], fileId });
  if (!token) throw new HttpError({ status: 401, errorCode: 'media.token_invalid', message: '上傳授權無效或已過期，請重新取得' });
  return token;
}

/**
 * 回報目前進度：GET /media/chunked/{fileId}。
 * @param input 請求、回應、共用狀態與檔案 id。
 */
async function handleStatus({ req, res, ctx, fileId }: { req: IncomingMessage; res: ServerResponse; ctx: MediaContext; fileId: string }): Promise<void> {
  const token = requireToken({ req, ctx, fileId });
  const { dir, manifest } = await openSession({ ctx, token });
  sendJson({ res, status: 200, body: { status: manifest.status, size: manifest.size, chunkSize: manifest.chunkSize, totalChunks: manifest.totalChunks, received: await receivedChunks(dir) } });
}

/**
 * 收一段：PUT /media/chunked/{fileId}/chunks/{index}，標頭 X-Chunk-Sha256 為這一段的 SHA-256。
 * @param input 請求、回應、共用狀態、檔案 id 與分段編號。
 */
async function handleChunk({ req, res, ctx, fileId, index }: { req: IncomingMessage; res: ServerResponse; ctx: MediaContext; fileId: string; index: number }): Promise<void> {
  const token = requireToken({ req, ctx, fileId });
  if (ctx.inFlight.has(fileId)) throw new HttpError({ status: 409, errorCode: 'media.upload_in_progress', message: '這個檔案正在確認中，請稍後再試' });
  const { dir, manifest } = await openSession({ ctx, token });
  if (manifest.status !== 'uploading') throw new HttpError({ status: 409, errorCode: 'media.chunked_closed', message: '這個檔案已經上傳完成' });
  if (!Number.isInteger(index) || index < 0 || index >= manifest.totalChunks) {
    throw new HttpError({ status: 400, errorCode: 'media.chunk_index_invalid', message: '分段編號超出範圍' });
  }
  const declaredHash = String(req.headers['x-chunk-sha256'] ?? '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(declaredHash)) throw new HttpError({ status: 400, errorCode: 'media.chunk_checksum_missing', message: '缺少分段的 SHA-256' });
  const expected = expectedChunkSize({ manifest, index });
  const body = await receiveBody({ req, dir: join(dir, 'incoming'), maxBytes: expected, exactBytes: expected });
  try {
    if (body.sha256 !== declaredHash) throw new HttpError({ status: 400, errorCode: 'media.chunk_checksum_mismatch', message: '分段內容與 SHA-256 不符，請重送這一段' });
    const target = join(dir, `${index}.chunk`);
    try {
      // link 不覆蓋既有的分段：同一段併發重送時只有一份會成功
      await link(body.path, target);
      await writeFile(join(dir, `${index}.sha256`), body.sha256);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const saved = await readFile(join(dir, `${index}.sha256`), 'utf8').catch(() => '');
      if (saved && saved !== body.sha256) throw new HttpError({ status: 409, errorCode: 'media.chunk_conflict', message: '這一段已經收過不同的內容' });
    }
  } finally {
    await unlink(body.path).catch(() => undefined);
  }
  await writeManifest({ dir, manifest });
  sendJson({ res, status: 200, body: { index, received: (await receivedChunks(dir)).length, totalChunks: manifest.totalChunks } });
}

/**
 * 完成：POST /media/chunked/{fileId}/complete。分段到齊後合併、比對檔頭、存檔並回呼 API；API 暫時無法連線時保留已存的物件，之後再呼叫一次只重試回呼。
 * @param input 請求、回應、共用狀態與檔案 id。
 */
async function handleComplete({ req, res, ctx, fileId }: { req: IncomingMessage; res: ServerResponse; ctx: MediaContext; fileId: string }): Promise<void> {
  const token = requireToken({ req, ctx, fileId });
  await withFileLock({
    ctx, fileId,
    work: async () => {
      const { dir, manifest } = await openSession({ ctx, token });
      if (manifest.status === 'uploading') {
        const received = await receivedChunks(dir);
        if (received.length !== manifest.totalChunks) {
          throw new HttpError({ status: 409, errorCode: 'media.chunks_missing', message: `還有 ${manifest.totalChunks - received.length} 段沒有上傳` });
        }
        const merged = await mergeChunks({ dir, manifest });
        if (merged.size !== manifest.size) {
          await unlink(merged.path).catch(() => undefined);
          throw new HttpError({ status: 400, errorCode: 'media.size_mismatch', message: '合併後的大小與宣告不符，請重新上傳' });
        }
        await storeUpload({ ctx, token, body: merged });
        manifest.status = 'stored';
        manifest.sha256 = merged.sha256;
        await writeManifest({ dir, manifest });
      }
      if (manifest.status === 'stored') {
        const result = await notifyApi({ ctx, token, size: manifest.size, sha256: manifest.sha256 ?? '' });
        if (result === 'unavailable') throw new HttpError({ status: 502, errorCode: 'media.api_unavailable', message: '檔案已收到，但暫時無法完成確認，請稍後重試' });
        if (result === 'rejected') {
          await ctx.storage.remove(token.key).catch(() => undefined);
          await rm(dir, { recursive: true, force: true });
          throw new HttpError({ status: 409, errorCode: 'media.not_accepted', message: '系統不接受這個檔案（可能已取消或大小不符），請重新上傳' });
        }
        manifest.status = 'completed';
        await writeManifest({ dir, manifest });
        // 確認後分段已無用處，只留紀錄讓重送的完成請求得到相同結果
        for (const index of await receivedChunks(dir)) {
          await unlink(join(dir, `${index}.chunk`)).catch(() => undefined);
          await unlink(join(dir, `${index}.sha256`)).catch(() => undefined);
        }
      }
      sendJson({ res, status: 200, body: { fileId, sizeBytes: manifest.size, sha256: manifest.sha256 } });
    },
  });
}

/**
 * 取消：DELETE /media/chunked/{fileId}。刪除分段，已存但未確認的物件一併刪除；已確認的檔案不受影響（要刪附件請經 API）。
 * @param input 請求、回應、共用狀態與檔案 id。
 */
async function handleCancel({ req, res, ctx, fileId }: { req: IncomingMessage; res: ServerResponse; ctx: MediaContext; fileId: string }): Promise<void> {
  const token = requireToken({ req, ctx, fileId });
  await withFileLock({
    ctx, fileId,
    work: async () => {
      const dir = sessionDir({ ctx, fileId });
      const manifest = await readManifest(dir);
      if (manifest?.status === 'completed') throw new HttpError({ status: 409, errorCode: 'media.chunked_closed', message: '這個檔案已經上傳完成' });
      if (manifest?.status === 'stored') await ctx.storage.remove(token.key);
      await rm(dir, { recursive: true, force: true });
      res.writeHead(204);
      res.end();
    },
  });
}

/**
 * 清除逾時的分段上傳；已存但一直沒確認的物件一併刪除，已完成的只刪紀錄。
 * @param ctx 共用狀態。
 */
async function cleanup(ctx: MediaContext): Promise<void> {
  const root = join(ctx.tmpDir, 'chunked');
  const names = await readdir(root).catch(() => [] as string[]);
  const now = Date.now();
  for (const name of names) {
    if (!isFileId(name) || ctx.inFlight.has(name)) continue;
    const dir = join(root, name);
    const manifest = await readManifest(dir).catch(() => null);
    const updatedAt = manifest?.updatedAt ?? (await stat(dir).catch(() => null))?.mtimeMs ?? now;
    if (now - updatedAt <= ctx.config.staleUploadMs) continue;
    if (manifest?.status === 'stored') await ctx.storage.remove(manifest.key).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
}

/** 分段上傳的路由模組。 */
const chunkedUpload: RouteModule = {
  name: '分段上傳',
  async handle({ req, res, url, ctx }) {
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments[0] !== 'media' || segments[1] !== 'chunked' || !segments[2] || !isFileId(segments[2])) return false;
    const fileId = segments[2];
    if (segments.length === 3 && req.method === 'GET') await handleStatus({ req, res, ctx, fileId });
    else if (segments.length === 3 && req.method === 'DELETE') await handleCancel({ req, res, ctx, fileId });
    else if (segments.length === 4 && segments[3] === 'complete' && req.method === 'POST') await handleComplete({ req, res, ctx, fileId });
    else if (segments.length === 5 && segments[3] === 'chunks' && /^\d{1,5}$/.test(segments[4]!) && req.method === 'PUT') await handleChunk({ req, res, ctx, fileId, index: Number(segments[4]) });
    else return false;
    return true;
  },
  cleanup,
};

export default chunkedUpload;

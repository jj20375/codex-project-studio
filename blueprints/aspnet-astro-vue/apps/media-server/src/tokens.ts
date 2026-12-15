/** @file 驗證 API 簽發的檔案 token：格式為「base64url(JSON).base64url(HMAC-SHA256)」，與 API 的 FileTokenService 是同一份契約。檔案服務只信任 token 內容，不讀取業務資料庫；任何欄位不符都視為無效。 */
import { createHmac, timingSafeEqual } from 'node:crypto';

/** token 的用途；上傳 token 不能拿來下載，反之亦然。chunked 是分段上傳。 */
export type TokenPurpose = 'upload' | 'chunked' | 'download';

/** token 內容；欄位名稱與 API 的 FileTokenPayload 一致。 */
export interface FileToken {
  /** 契約版本，目前為 1。 */ v: 1;
  /** 用途。 */ purpose: TokenPurpose;
  /** 檔案的公開識別碼（uuid），必須與網址中的一致。 */ fileId: string;
  /** 儲存位置（物件 key），由 API 決定，檔案服務不自己組。 */ key: string;
  /** 副檔名（小寫、不含點），決定要比對哪一種檔頭。 */ ext: string;
  /** 下載時回應的 Content-Type。 */ contentType: string;
  /** 原始檔名，下載時放在 Content-Disposition。 */ name: string;
  /** 上傳：單次上傳為大小上限、分段上傳為宣告的總大小（位元組）；下載為 0。 */ size: number;
  /** 分段上傳每段的大小（位元組）；其他用途為 0。 */ chunkSize: number;
  /** 下載時是否在瀏覽器內直接顯示（只對圖片與 PDF 有效）；上傳為 false。 */ inline: boolean;
  /** 到期時間（Unix 秒）。 */ exp: number;
}

/** fileId 的格式：小寫 uuid。 */
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 儲存 key 的格式：英數、斜線、連字號與底線，不可有 .. 或開頭斜線。 */
const keyPattern = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/;

/**
 * 以金鑰簽章 token 內容；測試與 API 端都用同樣的算法。
 * @param input 內容與金鑰。
 * @returns token 字串。
 */
export function signToken({ payload, secret }: { payload: FileToken; secret: string }): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

/**
 * 驗證 token：簽章、到期時間、用途與檔案識別碼都要符合。
 * @param input token、金鑰、預期用途、網址中的檔案識別碼與目前時間（毫秒）。
 * @returns 內容；任何一項不符時為 null（不區分原因，避免洩漏驗證細節）。
 */
export function verifyToken({ token, secret, purposes, fileId, now = Date.now() }: {
  token: string | null | undefined; secret: string; purposes: readonly TokenPurpose[]; fileId: string; now?: number;
}): FileToken | null {
  if (!token || token.length > 4096) return null;
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  const expected = createHmac('sha256', secret).update(body).digest();
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  let payload: FileToken;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as FileToken;
  } catch {
    return null;
  }
  if (payload.v !== 1 || !purposes.includes(payload.purpose) || payload.fileId !== fileId || !uuidPattern.test(payload.fileId)) return null;
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= now) return null;
  if (typeof payload.key !== 'string' || !keyPattern.test(payload.key) || payload.key.includes('..')) return null;
  if (typeof payload.ext !== 'string' || typeof payload.contentType !== 'string' || typeof payload.name !== 'string') return null;
  if (!Number.isSafeInteger(payload.size) || payload.size < 0 || !Number.isSafeInteger(payload.chunkSize) || payload.chunkSize < 0) return null;
  return payload;
}

/**
 * 從 Authorization 標頭取出 Bearer token。
 * @param header 標頭值。
 * @returns token；格式不對時為 null。
 */
export function bearer(header: string | undefined): string | null {
  const match = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(header ?? '');
  return match?.[1] ?? null;
}

/**
 * 檢查檔案 id 格式，路由比對用。
 * @param value 網址中的值。
 * @returns 是否為 uuid。
 */
export function isFileId(value: string): boolean {
  return uuidPattern.test(value);
}

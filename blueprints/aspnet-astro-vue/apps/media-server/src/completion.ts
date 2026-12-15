/** @file 上傳完成的共同流程：比對檔頭、存成正式物件（不覆蓋）、回呼 API 確認。單次上傳與分段上傳都經過這裡；API 確認之前，附件在資料庫中仍是 uploading，使用者看不到也下載不了。 */
import { unlink } from 'node:fs/promises';
import { matchesFileType } from './file-types.ts';
import { HttpError, type MediaContext, type ReceivedBody } from './http-utils.ts';
import type { FileToken } from './tokens.ts';

/** 回呼 API 的逾時（毫秒）。 */
const callbackTimeoutMs = 15_000;

/**
 * 比對檔頭並存成正式物件；成功或失敗都會刪除暫存檔。
 * @param input 共用狀態、token 與收到的檔案。
 */
export async function storeUpload({ ctx, token, body }: { ctx: MediaContext; token: FileToken; body: ReceivedBody }): Promise<void> {
  try {
    if (!matchesFileType({ ext: token.ext, head: body.head })) {
      throw new HttpError({ status: 415, errorCode: 'media.type_mismatch', message: '檔案內容與副檔名不符，或不是允許的檔案類型' });
    }
    const result = await ctx.storage.put({ key: token.key, filePath: body.path, size: body.size, contentType: token.contentType });
    if (result === 'exists') {
      throw new HttpError({ status: 409, errorCode: 'media.already_uploaded', message: '這個檔案已經上傳過了' });
    }
  } finally {
    await unlink(body.path).catch(() => undefined);
  }
}

/**
 * 通知 API 檔案已存好；API 會再核對大小與狀態，確認後附件才變成可用。
 * @param input 共用狀態、token、實際大小與雜湊。
 * @returns accepted 為 API 已確認；rejected 為 API 明確拒絕（例如附件已刪除、大小不符），物件應移除；unavailable 為 API 暫時無法連線，可稍後重試。
 */
export async function notifyApi({ ctx, token, size, sha256 }: { ctx: MediaContext; token: FileToken; size: number; sha256: string }): Promise<'accepted' | 'rejected' | 'unavailable'> {
  try {
    const response = await fetch(`${ctx.config.apiUrl}/api/internal/files/${token.fileId}/completed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-media-callback-secret': ctx.config.callbackSecret },
      body: JSON.stringify({ sizeBytes: size, sha256 }),
      signal: AbortSignal.timeout(callbackTimeoutMs),
    });
    if (response.ok) return 'accepted';
    return response.status >= 500 ? 'unavailable' : 'rejected';
  } catch {
    return 'unavailable';
  }
}

/**
 * 單次上傳的完成：存檔後回呼；API 沒有確認時移除剛存的物件，讓使用者可以重新上傳同一個檔案。
 * @param input 共用狀態、token 與收到的檔案。
 */
export async function completeUpload({ ctx, token, body }: { ctx: MediaContext; token: FileToken; body: ReceivedBody }): Promise<void> {
  await storeUpload({ ctx, token, body });
  const result = await notifyApi({ ctx, token, size: body.size, sha256: body.sha256 });
  if (result === 'accepted') return;
  await ctx.storage.remove(token.key).catch(error => console.error('[media-server] 移除未確認的物件失敗', error));
  throw result === 'rejected'
    ? new HttpError({ status: 409, errorCode: 'media.not_accepted', message: '系統不接受這個檔案（可能已取消或大小不符），請重新上傳' })
    : new HttpError({ status: 502, errorCode: 'media.api_unavailable', message: '暫時無法完成上傳，請稍後再試' });
}

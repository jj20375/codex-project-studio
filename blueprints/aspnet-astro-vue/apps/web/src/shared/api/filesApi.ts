/** @file 受控附件 API 的封裝與上傳流程：先向 API 取得上傳授權（API 檢查權限、類型與大小），再帶 token 直接把檔案送到檔案服務；下載前每次向 API 取得短效連結。勾選分段上傳能力時，大型檔案自動改用 chunkedUpload.ts 分段續傳。 */
import { basePath } from '@/shared/routing/appPath';
import { toQueryString, type ListQuery, type PagedResult } from '@/shared/table/dataTable';
import { ApiError, readApiError, requestJson } from './apiClient';

/** 附件掛在哪一筆業務資料上。 */
export interface FileOwner {
  /** 業務資料類型代號（例如 library、quote），對應後端註冊的附件授權。 */ ownerType: string;
  /** 業務資料識別碼；檔案庫為 0。 */ ownerId: number;
  /** 分類代號；沒有分類為 null。 */ category?: string | null;
}

/** 一個已完成的附件，對應後端 FileResponse。 */
export interface StoredFile {
  /** 檔案對外識別碼（uuid）。 */ fileId: string;
  /** 原始檔名。 */ fileName: string;
  /** Content-Type。 */ contentType: string;
  /** 大小（位元組）。 */ sizeBytes: number;
  /** 分類代號。 */ category: string | null;
  /** 上傳者帳號。 */ createdBy: number | null;
  /** 上傳時間（ISO 8601）。 */ createdAt: string;
}

/** 上傳授權，對應後端 UploadTicketResponse。 */
export interface UploadTicket {
  /** 檔案對外識別碼。 */ fileId: string;
  /** 上傳方式。 */ mode: 'single' | 'chunked';
  /** 檔案服務的上傳網址（站內路徑，不含對外前綴）。 */ uploadUrl: string;
  /** 上傳 token。 */ token: string;
  /** token 到期時間（ISO 8601）。 */ expiresAt: string;
  /** 分段大小（位元組）；單次上傳為 0。 */ chunkSize: number;
}

/** 上傳進度。 */
export interface UploadProgress {
  /** 已送出的位元組數。 */ loaded: number;
  /** 檔案總位元組數。 */ total: number;
}

/** 分段上傳的實作（分段上傳能力的 chunkedUpload.ts 預設匯出）；沒有勾選時不存在，一律單次上傳。 */
export interface ChunkedUploader {
  /** 檔案大於這個位元組數時改用分段上傳。 */ threshold: number;
  /**
   * 分段上傳一個檔案。
   * @param input 檔案、所屬資料、進度回呼與取消訊號。
   * @returns 完成的檔案識別碼。
   */
  upload(input: { file: File; owner: FileOwner; onProgress?: (progress: UploadProgress) => void; signal?: AbortSignal }): Promise<string>;
}

/** 勾選分段上傳能力時存在的實作。 */
const chunked = Object.values(import.meta.glob<{ default: ChunkedUploader }>('./chunkedUpload.ts', { eager: true }))[0]?.default ?? null;

/**
 * 檔案服務的站內路徑轉成實際網址（加上對外路徑前綴；檔案服務與網站同源）。
 * @param path API 回傳的路徑，例如 /media/files/…。
 * @returns 實際網址。
 */
export function mediaUrl(path: string): string {
  return `${basePath}${path}`;
}

/**
 * 列出某筆業務資料的附件。
 * @param input 所屬資料、列表條件與取消訊號。
 * @returns 這一頁的附件。
 */
export function listFilesApi({ owner, query, signal }: { owner: FileOwner; query: ListQuery; signal?: AbortSignal }): Promise<PagedResult<StoredFile>> {
  const ownerQuery = `ownerType=${encodeURIComponent(owner.ownerType)}&ownerId=${owner.ownerId}`;
  const listQuery = toQueryString(query);
  return requestJson<PagedResult<StoredFile>>({ url: `/api/files?${ownerQuery}${listQuery ? `&${listQuery.slice(1)}` : ''}`, signal, fallback: '無法取得附件' });
}

/**
 * 開始上傳，取得上傳授權。
 * @param input 檔案、所屬資料與上傳方式。
 * @returns 上傳授權。
 */
export function beginUploadApi({ file, owner, mode }: { file: File; owner: FileOwner; mode: 'single' | 'chunked' }): Promise<UploadTicket> {
  return requestJson<UploadTicket>({
    url: mode === 'chunked' ? '/api/files/chunked-uploads' : '/api/files/uploads',
    method: 'POST',
    body: { ownerType: owner.ownerType, ownerId: owner.ownerId, category: owner.category ?? null, fileName: file.name, sizeBytes: file.size },
    fallback: '無法開始上傳',
  });
}

/**
 * 換發上傳 token（大型檔案上傳到一半 token 過期時續傳用）。
 * @param fileId 檔案對外識別碼。
 * @returns 新的上傳授權。
 */
export function renewUploadApi(fileId: string): Promise<UploadTicket> {
  return requestJson<UploadTicket>({ url: `/api/files/${fileId}/upload-token`, method: 'POST', fallback: '無法繼續上傳' });
}

/**
 * 取得下載連結；連結短時間內有效，每次下載前重新取得。
 * @param input 檔案識別碼與是否在瀏覽器內顯示。
 * @returns 實際網址（已加上對外前綴）。
 */
export async function downloadUrlApi({ fileId, inline = false }: { fileId: string; inline?: boolean }): Promise<string> {
  const result = await requestJson<{ url: string }>({ url: `/api/files/${fileId}/download-url?inline=${inline}`, fallback: '無法取得下載連結' });
  return mediaUrl(result.url);
}

/**
 * 刪除附件。
 * @param fileId 檔案對外識別碼。
 */
export function deleteFileApi(fileId: string): Promise<void> {
  return requestJson<void>({ url: `/api/files/${fileId}`, method: 'DELETE', fallback: '刪除附件失敗' });
}

/**
 * 單次上傳：以 XMLHttpRequest 送出才能回報上傳進度（fetch 沒有上傳進度事件）。
 * @param input 上傳授權、檔案、進度回呼與取消訊號。
 */
function sendSingle({ ticket, file, onProgress, signal }: { ticket: UploadTicket; file: File; onProgress?: (progress: UploadProgress) => void; signal?: AbortSignal }): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', mediaUrl(ticket.uploadUrl));
    request.setRequestHeader('authorization', `Bearer ${ticket.token}`);
    request.upload.onprogress = event => onProgress?.({ loaded: event.loaded, total: file.size });
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        resolve();
        return;
      }
      void readApiError({ response: new Response(request.responseText, { status: request.status }), fallback: '上傳失敗' }).then(reject);
    };
    request.onerror = () => reject(new ApiError({ status: 0, message: '網路中斷，上傳失敗' }));
    request.onabort = () => reject(new DOMException('已取消上傳', 'AbortError'));
    signal?.addEventListener('abort', () => request.abort(), { once: true });
    request.send(file);
  });
}

/**
 * 上傳一個檔案：大型檔案且勾選了分段上傳時分段續傳，否則單次上傳。
 * @param input 檔案、所屬資料、進度回呼與取消訊號。
 * @returns 完成的檔案識別碼。
 */
export async function uploadFile({ file, owner, onProgress, signal }: { file: File; owner: FileOwner; onProgress?: (progress: UploadProgress) => void; signal?: AbortSignal }): Promise<string> {
  if (chunked && file.size > chunked.threshold) return chunked.upload({ file, owner, onProgress, signal });
  const ticket = await beginUploadApi({ file, owner, mode: 'single' });
  await sendSingle({ ticket, file, onProgress, signal });
  onProgress?.({ loaded: file.size, total: file.size });
  return ticket.fileId;
}

/** 是否支援分段上傳（決定畫面上顯示的大小上限說明）。 */
export const supportsChunkedUpload = chunked !== null;

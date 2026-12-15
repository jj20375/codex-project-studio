/** @file 分段上傳（分段上傳能力）：向 API 取得分段授權後，依檔案服務回報的進度只補送缺少的分段（中斷、重新整理後同一個上傳也能續傳），每段附 SHA-256，最後請檔案服務合併並確認。token 過期時向 API 換發；同一個檔案的上傳記在 localStorage，再次選同一個檔案時自動續傳。 */
import { ApiError, readApiError } from './apiClient';
import { beginUploadApi, mediaUrl, renewUploadApi, type ChunkedUploader, type FileOwner, type UploadProgress, type UploadTicket } from './filesApi';
import { basePath } from '@/shared/routing/appPath';

/** 同時上傳的分段數。 */
const parallel = 3;
/** 單一分段失敗時的重試次數。 */
const retries = 3;
/** 記錄進行中上傳的 localStorage 鍵前綴；依對外路徑前綴區分，避免同網域的其他專案互相覆蓋。 */
const storagePrefix = `media-chunked:${basePath || '/'}:`;

/** 檔案服務回報的進度。 */
interface ChunkedStatus {
  /** uploading 收分段中、stored 已存但未確認、completed 已完成。 */ status: 'uploading' | 'stored' | 'completed';
  /** 分段總數。 */ totalChunks: number;
  /** 已收到的分段編號。 */ received: number[];
}

/**
 * 同一個檔案（名稱、大小、修改時間與所屬資料）的記錄鍵。
 * @param input 檔案與所屬資料。
 * @returns localStorage 鍵。
 */
function resumeKey({ file, owner }: { file: File; owner: FileOwner }): string {
  return `${storagePrefix}${owner.ownerType}:${owner.ownerId}:${file.name}:${file.size}:${file.lastModified}`;
}

/**
 * 計算 SHA-256（十六進位小寫）。
 * @param data 內容。
 * @returns 雜湊。
 */
async function sha256(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * 送一個請求到檔案服務；token 過期（401）時換發一次再送。
 * @param input 授權（會被換發後的取代）、方法、路徑、內容與取消訊號。
 * @returns 回應。
 */
async function send({ ticket, method, path, body, headers, signal }: {
  ticket: { current: UploadTicket }; method: string; path: string; body?: ArrayBuffer; headers?: Record<string, string>; signal?: AbortSignal;
}): Promise<Response> {
  const request = () => fetch(mediaUrl(`${ticket.current.uploadUrl}${path}`), { method, body, signal, headers: { ...headers, authorization: `Bearer ${ticket.current.token}` } });
  let response = await request();
  if (response.status === 401) {
    ticket.current = await renewUploadApi(ticket.current.fileId);
    response = await request();
  }
  return response;
}

/**
 * 上傳一段，網路錯誤或伺服器暫時錯誤時重試。
 * @param input 授權、檔案、分段編號與取消訊號。
 */
async function sendChunk({ ticket, file, index, signal }: { ticket: { current: UploadTicket }; file: File; index: number; signal?: AbortSignal }): Promise<void> {
  const size = ticket.current.chunkSize;
  const data = await file.slice(index * size, Math.min(file.size, (index + 1) * size)).arrayBuffer();
  const hash = await sha256(data);
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await send({ ticket, method: 'PUT', path: `/chunks/${index}`, body: data, headers: { 'x-chunk-sha256': hash }, signal });
      if (response.ok) return;
      if (response.status < 500 || attempt >= retries) throw await readApiError({ response, fallback: '分段上傳失敗' });
    } catch (error) {
      if (signal?.aborted || error instanceof ApiError || attempt >= retries) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
  }
}

/** 分段上傳的實作。 */
const chunkedUploader: ChunkedUploader = {
  // 超過 32 MB 才分段；較小的檔案單次上傳比較快
  threshold: 32 * 1024 * 1024,

  async upload({ file, owner, onProgress, signal }: { file: File; owner: FileOwner; onProgress?: (progress: UploadProgress) => void; signal?: AbortSignal }): Promise<string> {
    const key = resumeKey({ file, owner });
    const saved = localStorage.getItem(key);
    let ticket: { current: UploadTicket };
    try {
      ticket = { current: saved ? await renewUploadApi(saved) : await beginUploadApi({ file, owner, mode: 'chunked' }) };
    } catch (error) {
      // 先前的上傳已失效（完成、刪除或逾時清除）：重新開始
      if (!saved || !(error instanceof ApiError)) throw error;
      localStorage.removeItem(key);
      ticket = { current: await beginUploadApi({ file, owner, mode: 'chunked' }) };
    }
    localStorage.setItem(key, ticket.current.fileId);

    const statusResponse = await send({ ticket, method: 'GET', path: '', signal });
    if (!statusResponse.ok) throw await readApiError({ response: statusResponse, fallback: '無法取得上傳進度' });
    const status = (await statusResponse.json()) as ChunkedStatus;
    const received = new Set(status.received);
    const chunkBytes = (index: number) => Math.min(file.size, (index + 1) * ticket.current.chunkSize) - index * ticket.current.chunkSize;
    let loaded = [...received].reduce((sum, index) => sum + chunkBytes(index), 0);
    onProgress?.({ loaded, total: file.size });

    if (status.status === 'uploading') {
      const pending = Array.from({ length: status.totalChunks }, (_, index) => index).filter(index => !received.has(index));
      const worker = async () => {
        for (let index = pending.shift(); index !== undefined; index = pending.shift()) {
          await sendChunk({ ticket, file, index, signal });
          loaded += chunkBytes(index);
          onProgress?.({ loaded, total: file.size });
        }
      };
      await Promise.all(Array.from({ length: parallel }, worker));
    }

    const done = await send({ ticket, method: 'POST', path: '/complete', signal });
    if (!done.ok) throw await readApiError({ response: done, fallback: '無法完成上傳' });
    localStorage.removeItem(key);
    onProgress?.({ loaded: file.size, total: file.size });
    return ticket.current.fileId;
  },
};

export default chunkedUploader;

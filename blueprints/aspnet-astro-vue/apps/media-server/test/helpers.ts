/** @file 測試共用：在暫存資料夾啟動檔案服務（本機資料夾儲存）與一個假的 API（接收完成回呼），並提供簽發 token 的工具。只在測試使用，不連外部服務。 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MediaConfig } from '../src/config.ts';
import type { RouteModule } from '../src/http-utils.ts';
import { createMediaServer } from '../src/server.ts';
import { FilesystemStorage } from '../src/storage-filesystem.ts';
import { signToken, type FileToken } from '../src/tokens.ts';

/** 測試用的 token 金鑰。 */
export const tokenSecret = 'test-token-secret-0123456789-abcdefghijklmnop';
/** 測試用的回呼秘密。 */
export const callbackSecret = 'test-callback-secret-0123456789-abcdefghijkl';

/** 假 API 收到的完成回呼。 */
export interface CallbackRecord {
  /** 檔案 id。 */ fileId: string;
  /** 回呼帶的秘密。 */ secret: string | undefined;
  /** 回呼內容。 */ body: { sizeBytes: number; sha256: string };
}

/** 測試環境。 */
export interface TestEnv {
  /** 檔案服務的網址。 */ baseUrl: string;
  /** 假 API 收到的回呼。 */ callbacks: CallbackRecord[];
  /** 假 API 接下來回應的狀態碼，預設 204。 */ setCallbackStatus(status: number): void;
  /** 本機資料夾儲存。 */ storage: FilesystemStorage;
  /** 關閉伺服器並刪除暫存資料夾。 */ close(): Promise<void>;
}

/**
 * 伺服器開始監聽並回傳位址。
 * @param server 伺服器。
 * @returns http://127.0.0.1:port。
 */
async function listen(server: Server): Promise<string> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/**
 * 啟動檔案服務與假 API。
 * @param modules 要載入的可選模組。
 * @returns 測試環境。
 */
export async function startEnv(modules: readonly RouteModule[] = []): Promise<TestEnv> {
  const dataDir = await mkdtemp(join(tmpdir(), 'media-server-test-'));
  const callbacks: CallbackRecord[] = [];
  let callbackStatus = 204;
  const api = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', chunk => parts.push(chunk as Buffer));
    req.on('end', () => {
      const match = /^\/api\/internal\/files\/([0-9a-f-]+)\/completed$/.exec(req.url ?? '');
      if (match) callbacks.push({ fileId: match[1]!, secret: req.headers['x-media-callback-secret'] as string | undefined, body: JSON.parse(Buffer.concat(parts).toString('utf8')) as CallbackRecord['body'] });
      res.writeHead(match ? callbackStatus : 404);
      res.end();
    });
  });
  const apiUrl = await listen(api);
  const config: MediaConfig = { host: '127.0.0.1', port: 0, tokenSecret, callbackSecret, apiUrl, dataDir, storage: 'filesystem', s3: null, staleUploadMs: 60_000, cleanupIntervalMs: 60_000 };
  const storage = new FilesystemStorage(dataDir);
  const { server } = createMediaServer({ config, storage, modules });
  const baseUrl = await listen(server);
  return {
    baseUrl, callbacks, storage,
    setCallbackStatus: status => { callbackStatus = status; },
    close: async () => {
      await new Promise(resolve => server.close(resolve));
      await new Promise(resolve => api.close(resolve));
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

/**
 * 簽發測試用 token；未指定的欄位用合理的預設值。
 * @param overrides 要覆寫的欄位。
 * @returns token 與內容。
 */
export function issue(overrides: Partial<FileToken> = {}): { token: string; payload: FileToken } {
  const fileId = overrides.fileId ?? randomUUID();
  const payload: FileToken = {
    v: 1, purpose: 'upload', fileId, key: `2026/12/${fileId}`, ext: 'pdf', contentType: 'application/pdf', name: '報價單.pdf',
    size: 1024 * 1024, chunkSize: 0, inline: false, exp: Math.floor(Date.now() / 1000) + 600, ...overrides,
  };
  return { token: signToken({ payload, secret: tokenSecret }), payload };
}

/**
 * 產生指定大小、開頭為 PDF 檔頭的內容。
 * @param size 位元組數。
 * @returns 內容。
 */
export function pdfBytes(size: number): Buffer {
  const data = Buffer.alloc(size, 0x41);
  Buffer.from('%PDF-1.7\n').copy(data);
  for (let index = 9; index < size; index += 1) data[index] = (index * 31) % 251;
  return data;
}

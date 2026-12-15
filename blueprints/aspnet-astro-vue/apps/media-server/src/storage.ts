/** @file 正式檔案的儲存介面：本機資料夾或 S3 相容物件儲存，由設定切換，上傳與下載流程不必知道差異。存入一律不覆蓋既有物件，避免重送或競態把已確認的檔案換掉。 */
import type { Readable } from 'node:stream';
import type { MediaConfig } from './config.ts';

/** 讀取的位元組範圍（含頭尾）。 */
export interface ByteRange {
  /** 起始位置。 */ start: number;
  /** 結束位置（含）。 */ end: number;
}

/** 讀取結果。 */
export interface StoredObject {
  /** 內容。 */ body: Readable;
  /** 物件總大小（位元組）。 */ size: number;
}

/** 正式檔案的儲存。 */
export interface ObjectStorage {
  /**
   * 把暫存檔存成正式物件；物件已存在時不覆蓋。
   * @param input 物件 key、暫存檔路徑、大小與 Content-Type。
   * @returns stored 為這次新存入，exists 為 key 早已存在（呼叫端應視為衝突）。
   */
  put(input: { key: string; filePath: string; size: number; contentType: string }): Promise<'stored' | 'exists'>;
  /**
   * 讀取物件；指定範圍時只讀那一段。
   * @param input 物件 key 與範圍。
   * @returns 內容與總大小；不存在時為 null。
   */
  get(input: { key: string; range?: ByteRange }): Promise<StoredObject | null>;
  /**
   * 物件大小。
   * @param key 物件 key。
   * @returns 位元組數；不存在時為 null。
   */
  size(key: string): Promise<number | null>;
  /**
   * 刪除物件；不存在時不算錯誤。
   * @param key 物件 key。
   */
  remove(key: string): Promise<void>;
}

/**
 * 依設定建立儲存；S3 的套件只在使用時才載入，本機開發不需要它也能啟動。
 * @param config 檔案服務設定。
 * @returns 儲存。
 */
export async function createStorage(config: MediaConfig): Promise<ObjectStorage> {
  if (config.storage === 's3' && config.s3) {
    const { S3Storage } = await import('./storage-s3.ts');
    return new S3Storage(config.s3);
  }
  const { FilesystemStorage } = await import('./storage-filesystem.ts');
  return new FilesystemStorage(config.dataDir);
}

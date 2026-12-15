/** @file 檔案服務的設定：只從環境變數讀取，啟動時檢查秘密與必要值，錯誤訊息不印出秘密本身。 */
import { resolve } from 'node:path';

/** 儲存方式：filesystem 存在本機資料夾（本機開發），s3 存在 S3 相容的物件儲存（部署預設 MinIO）。 */
export type StorageDriver = 'filesystem' | 's3';

/** S3 相容物件儲存的連線設定。 */
export interface S3Settings {
  /** 端點，例如 http://minio:9000；AWS S3 留空。 */ endpoint: string | undefined;
  /** 區域；MinIO 隨意填，預設 us-east-1。 */ region: string;
  /** bucket 名稱。 */ bucket: string;
  /** 只能存取這個 bucket 的帳號（不可用儲存服務的管理者帳號）。 */ accessKey: string;
  /** 該帳號的密碼。 */ secretKey: string;
}

/** 檔案服務設定。 */
export interface MediaConfig {
  /** 監聽的 IP；容器內為 0.0.0.0，本機開發只聽 127.0.0.1。 */ host: string;
  /** 監聽的 port。 */ port: number;
  /** 驗證 API 簽發的上傳與下載 token 的金鑰，與 API 的 Media__TokenSecret 相同。 */ tokenSecret: string;
  /** 回呼 API 與 API 呼叫內部端點時互相驗證的秘密，與 API 的 Media__CallbackSecret 相同。 */ callbackSecret: string;
  /** API 的內部位址（不經過 nginx），例如 http://api:8080。 */ apiUrl: string;
  /** 暫存資料夾：上傳中的檔案與分段；filesystem 模式的正式檔案也放在這個資料夾的 objects/ 底下。 */ dataDir: string;
  /** 儲存方式。 */ storage: StorageDriver;
  /** storage 為 s3 時的連線設定。 */ s3: S3Settings | null;
  /** 未完成的上傳保留多久（毫秒）；超過後由清理工作刪除暫存。 */ staleUploadMs: number;
  /** 清理工作的間隔（毫秒）。 */ cleanupIntervalMs: number;
}

/** 範本裡的預設值；正式環境的部署腳本會換成隨機值，看到這個值代表設定沒換。 */
const placeholder = 'change-me';

/**
 * 讀取必填的秘密。
 * @param env 環境變數。
 * @param key 變數名稱。
 * @param minLength 最短長度；物件儲存的密碼有長度上限，另外指定較短的下限。
 * @returns 秘密。
 */
function secret(env: NodeJS.ProcessEnv, key: string, minLength = 32): string {
  const value = env[key]?.trim() ?? '';
  if (value.length < minLength || value.startsWith(placeholder)) {
    throw new Error(`${key} 未設定或太短（至少 ${minLength} 字元的隨機字串，不可使用範本值）`);
  }
  return value;
}

/**
 * 讀取正整數設定。
 * @param env 環境變數。
 * @param key 變數名稱。
 * @param fallback 沒設定時的值。
 * @returns 數值。
 */
function positive(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${key} 須為正整數`);
  return value;
}

/**
 * 從環境變數組出設定；缺少必要值時丟出錯誤，讓服務啟動失敗而不是帶著錯誤設定運作。
 * @param env 環境變數，預設 process.env。
 * @returns 設定。
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): MediaConfig {
  const storage = (env.MEDIA_STORAGE ?? 'filesystem').trim() as StorageDriver;
  if (storage !== 'filesystem' && storage !== 's3') throw new Error('MEDIA_STORAGE 須為 filesystem 或 s3');
  const apiUrl = (env.MEDIA_API_URL ?? 'http://127.0.0.1:5080').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+$/.test(apiUrl)) throw new Error('MEDIA_API_URL 須為 http(s)://主機[:port]，不含路徑');
  let s3: S3Settings | null = null;
  if (storage === 's3') {
    const bucket = env.MEDIA_S3_BUCKET?.trim() ?? '';
    const accessKey = env.MEDIA_S3_ACCESS_KEY?.trim() ?? '';
    if (!bucket || !accessKey) throw new Error('MEDIA_STORAGE=s3 時必須設定 MEDIA_S3_BUCKET 與 MEDIA_S3_ACCESS_KEY');
    s3 = { endpoint: env.MEDIA_S3_ENDPOINT?.trim() || undefined, region: env.MEDIA_S3_REGION?.trim() || 'us-east-1', bucket, accessKey, secretKey: secret(env, 'MEDIA_S3_SECRET_KEY', 8) };
  }
  return {
    host: env.MEDIA_HOST?.trim() || '127.0.0.1',
    port: positive(env, 'MEDIA_PORT', 5100),
    tokenSecret: secret(env, 'MEDIA_TOKEN_SECRET'),
    callbackSecret: secret(env, 'MEDIA_CALLBACK_SECRET'),
    apiUrl,
    dataDir: resolve(env.MEDIA_DATA_DIR?.trim() || 'data'),
    storage,
    s3,
    staleUploadMs: positive(env, 'MEDIA_STALE_UPLOAD_HOURS', 24) * 3_600_000,
    cleanupIntervalMs: positive(env, 'MEDIA_CLEANUP_MINUTES', 30) * 60_000,
  };
}

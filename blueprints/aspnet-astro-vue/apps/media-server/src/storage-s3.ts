/** @file S3 相容物件儲存（部署預設為同一個 compose 內的 MinIO）：存入時帶 If-None-Match: * 不覆蓋既有物件，讀取支援範圍。使用只能存取單一 bucket 的帳號，不使用儲存服務的管理者帳號。 */
import { createReadStream } from 'node:fs';
import type { Readable } from 'node:stream';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import type { S3Settings } from './config.ts';
import type { ByteRange, ObjectStorage, StoredObject } from './storage.ts';

/**
 * 是否為「物件不存在」的錯誤。
 * @param error 例外。
 * @returns 是否為 404。
 */
function notFound(error: unknown): boolean {
  return error instanceof S3ServiceException && (error.$metadata.httpStatusCode === 404 || error.name === 'NoSuchKey' || error.name === 'NotFound');
}

/** S3 相容物件儲存。 */
export class S3Storage implements ObjectStorage {
  /** S3 用戶端。 */
  private readonly client: S3Client;
  /** bucket 名稱。 */
  private readonly bucket: string;

  /**
   * @param settings 連線設定。
   */
  constructor(settings: S3Settings) {
    this.bucket = settings.bucket;
    this.client = new S3Client({
      region: settings.region,
      endpoint: settings.endpoint,
      // MinIO 以路徑區分 bucket（http://minio:9000/bucket/key），不使用子網域
      forcePathStyle: Boolean(settings.endpoint),
      credentials: { accessKeyId: settings.accessKey, secretAccessKey: settings.secretKey },
    });
  }

  /** @inheritdoc */
  async put({ key, filePath, size, contentType }: { key: string; filePath: string; size: number; contentType: string }): Promise<'stored' | 'exists'> {
    try {
      await this.client.send(new PutObjectCommand({
        Bucket: this.bucket, Key: key, Body: createReadStream(filePath), ContentLength: size, ContentType: contentType, IfNoneMatch: '*',
      }));
      return 'stored';
    } catch (error) {
      if (error instanceof S3ServiceException && (error.$metadata.httpStatusCode === 412 || error.name === 'PreconditionFailed')) return 'exists';
      throw error;
    }
  }

  /** @inheritdoc */
  async get({ key, range }: { key: string; range?: ByteRange }): Promise<StoredObject | null> {
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: range ? `bytes=${range.start}-${range.end}` : undefined }));
      const total = range ? Number(/\/(\d+)$/.exec(result.ContentRange ?? '')?.[1] ?? Number.NaN) : result.ContentLength ?? Number.NaN;
      if (!result.Body || !Number.isFinite(total)) throw new Error('物件儲存回應缺少內容或大小');
      return { body: result.Body as Readable, size: total };
    } catch (error) {
      if (notFound(error)) return null;
      throw error;
    }
  }

  /** @inheritdoc */
  async size(key: string): Promise<number | null> {
    try {
      const result = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return result.ContentLength ?? null;
    } catch (error) {
      if (notFound(error)) return null;
      throw error;
    }
  }

  /** @inheritdoc */
  async remove(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

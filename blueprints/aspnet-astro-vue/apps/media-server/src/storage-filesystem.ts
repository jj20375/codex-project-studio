/** @file 本機資料夾儲存：正式檔案放在資料夾的 objects/ 底下，以硬連結存入（同一個檔案系統、原子且不覆蓋）。只用於本機開發與單機小量部署；key 已由 token 驗證過格式，這裡再確認不會跑出 objects/。 */
import { createReadStream } from 'node:fs';
import { link, mkdir, stat, unlink } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { ByteRange, ObjectStorage, StoredObject } from './storage.ts';

/** 本機資料夾儲存。 */
export class FilesystemStorage implements ObjectStorage {
  /** 正式檔案的根目錄。 */
  private readonly root: string;

  /**
   * @param dataDir 檔案服務的資料夾。
   */
  constructor(dataDir: string) {
    this.root = resolve(dataDir, 'objects');
  }

  /**
   * key 對應的檔案路徑。
   * @param key 物件 key。
   * @returns 絕對路徑。
   */
  private pathOf(key: string): string {
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) throw new Error('物件 key 不合法');
    return path;
  }

  /** @inheritdoc */
  async put({ key, filePath }: { key: string; filePath: string; size: number; contentType: string }): Promise<'stored' | 'exists'> {
    const target = this.pathOf(key);
    await mkdir(dirname(target), { recursive: true });
    try {
      // link 在目標已存在時失敗，不會覆蓋；成功後暫存檔由呼叫端刪除
      await link(filePath, target);
      return 'stored';
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return 'exists';
      throw error;
    }
  }

  /** @inheritdoc */
  async get({ key, range }: { key: string; range?: ByteRange }): Promise<StoredObject | null> {
    const size = await this.size(key);
    if (size === null) return null;
    const body = createReadStream(this.pathOf(key), range ? { start: range.start, end: range.end } : {});
    return { body, size };
  }

  /** @inheritdoc */
  async size(key: string): Promise<number | null> {
    try {
      const info = await stat(this.pathOf(key));
      return info.isFile() ? info.size : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  /** @inheritdoc */
  async remove(key: string): Promise<void> {
    await unlink(this.pathOf(key)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

/** @file 收集工作區 project/ 中要匯出的檔案；純檔案系統操作，不讀取設定。 */
import { readdir, lstat } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { resolve } from 'node:path';

/** 不匯出的目錄名稱：相依套件、版控與建置產物。 */
const skippedDirectories = new Set(['node_modules', '.git', 'dist', '.astro', '.runtime', '.venv', '__pycache__']);
/** 判斷是否為秘密設定檔；.env.example 與 .env.<模式>-<應用>.local.example 等範例檔可以匯出。 @param name 檔名。 @returns 是否略過。 */
function secretFile(name: string) { return (name === '.env' || name.startsWith('.env.')) && !/^\.env(?:\.[a-z0-9-]+)*\.example$/i.test(name); }

/** 深度優先收集一般檔案，略過 symlink。 @param root 工作區的 project/ 絕對路徑。 @returns 相對路徑與大小。 */
export async function collectProjectFiles(root: string): Promise<Array<{ path: string; size: number }>> {
  const files: Array<{ path: string; size: number }> = [];
  /** 累計大小，超過上限即停止。 */
  let total = 0;
  /** @param relative 以 / 分隔、相對於 root 的目錄。 */
  async function walk(relative: string) {
    const directory = relative ? resolve(root, relative) : root;
    let entries: Dirent[];
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) { if (!relative && (error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { if (!skippedDirectories.has(entry.name)) await walk(path); continue; }
      if (!entry.isFile() || secretFile(entry.name)) continue;
      const { size } = await lstat(resolve(root, path));
      total += size;
      if (files.length >= 5000 || total > 200 * 1024 * 1024) throw new Error('專案超過 5000 個檔案或 200 MB，請先清理再匯出');
      files.push({ path, size });
    }
  }
  await walk('');
  return files;
}

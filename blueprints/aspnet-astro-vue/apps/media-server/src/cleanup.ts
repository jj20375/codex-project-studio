/** @file 定期清理：刪除逾時未完成的單次上傳暫存檔，並呼叫各可選模組自己的清理（例如過期的分段）。已存入但 API 未確認或已作廢的正式物件由 API 的清理工作經內部端點清除，這裡不判斷業務狀態。 */
import { readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { MediaContext, RouteModule } from './http-utils.ts';

/**
 * 刪除資料夾內修改時間早於期限的檔案；資料夾不存在時略過。
 * @param input 資料夾、期限（毫秒）與目前時間。
 * @returns 刪除的檔案數。
 */
export async function removeStaleFiles({ dir, olderThanMs, now = Date.now() }: { dir: string; olderThanMs: number; now?: number }): Promise<number> {
  const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [] as string[];
    throw error;
  });
  let removed = 0;
  for (const name of names) {
    const path = join(dir, name);
    const info = await stat(path).catch(() => null);
    if (info?.isFile() && now - info.mtimeMs > olderThanMs) {
      await unlink(path).catch(() => undefined);
      removed += 1;
    }
  }
  return removed;
}

/**
 * 執行一次清理；個別失敗只記錄，不影響服務。
 * @param input 共用狀態與可選模組。
 */
export async function runCleanup({ ctx, modules }: { ctx: MediaContext; modules: readonly RouteModule[] }): Promise<void> {
  try {
    await removeStaleFiles({ dir: join(ctx.tmpDir, 'single'), olderThanMs: ctx.config.staleUploadMs });
  } catch (error) {
    console.error('[media-server] 清理暫存檔失敗', error);
  }
  for (const module of modules) {
    try {
      await module.cleanup?.(ctx);
    } catch (error) {
      console.error(`[media-server] ${module.name} 清理失敗`, error);
    }
  }
}

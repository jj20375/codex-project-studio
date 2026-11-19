/** @file 盤點並清理指定聊天的 project，絕不跟隨符號連結離開工作區。 */
import { createHash } from 'node:crypto';
import { lstat, readdir, realpath, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

/** 確認清理目標及其父目錄皆為實體目錄。 */
async function target({ workspace, sessionId }: { workspace: string; sessionId: string }) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) throw new Error('無效的聊天識別碼');
  const root = resolve(await realpath(workspace), sessionId);
  const project = resolve(root, 'project');
  try {
    if ((await realpath(root)) !== root || (await realpath(project)) !== project || !(await lstat(project)).isDirectory()) throw new Error('工作區路徑無效');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('此聊天沒有可清理的專案');
    throw error;
  }
  return project;
}

/** 判斷專案目錄是否存在，異常路徑仍回報錯誤。 */
export async function projectExists({ workspace, sessionId }: { workspace: string; sessionId: string }) {
  try { await target({ workspace, sessionId }); return true; }
  catch (error) { if (error instanceof Error && error.message === '此聊天沒有可清理的專案') return false; throw error; }
}

/** 產生完整項目數與容量，指紋用於拒絕確認後發生變化的內容。 */
export async function inspectProject({ workspace, sessionId }: { workspace: string; sessionId: string }) {
  const project = await target({ workspace, sessionId });
  const hash = createHash('sha256');
  const rootInfo = await lstat(project, { bigint: true });
  hash.update(JSON.stringify([rootInfo.ino.toString(), rootInfo.mtimeNs.toString(), rootInfo.ctimeNs.toString()]));
  const entries: Array<{ name: string; bytes: number; count: number }> = [];
  let bytes = 0;
  let count = 0;
  async function walk(path: string, relative: string, summary: { bytes: number; count: number }) {
    const info = await lstat(path, { bigint: true });
    hash.update(JSON.stringify([relative, info.mode.toString(), info.size.toString(), info.mtimeNs.toString(), info.ctimeNs.toString(), info.ino.toString()]));
    count++; summary.count++;
    if (info.isFile()) { const size = Number(info.size); bytes += size; summary.bytes += size; }
    if (info.isDirectory()) for (const name of (await readdir(path)).sort()) await walk(resolve(path, name), `${relative}/${name}`, summary);
  }
  for (const name of (await readdir(project)).sort()) {
    const summary = { name, bytes: 0, count: 0 };
    await walk(resolve(project, name), name, summary);
    entries.push(summary);
  }
  return { entries, bytes, count, fingerprint: hash.digest('hex') };
}

/** 僅在盤點結果一致時刪除指定 project；其他工作區和主機匯出資料不受影響。 */
export async function cleanupProject({ workspace, sessionId, fingerprint }: { workspace: string; sessionId: string; fingerprint: string }) {
  const current = await inspectProject({ workspace, sessionId });
  if (current.fingerprint !== fingerprint) throw new Error('專案內容已變更，請重新檢視清單');
  const project = await target({ workspace, sessionId });
  await rm(project, { recursive: true, force: false });
  return { bytes: current.bytes, count: current.count };
}

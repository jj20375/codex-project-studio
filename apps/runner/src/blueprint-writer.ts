/** @file 寫入已確認的藍圖檔案，只接受工作區內的相對路徑，拒絕覆蓋或穿越連結。 */
import { link, lstat, mkdir, mkdtemp, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';

/** 只接受 API 傳來的固定檔案清單，避免逾量或路徑逃逸。 */
const inputSchema = z.object({
  sessionId: z.uuid(),
  files: z.array(z.object({
    path: z.string().max(240).refine(path => path.split('/').every(part =>
      /^[a-zA-Z0-9._-]+$/.test(part) && part !== '.' && part !== '..')),
    text: z.string().max(640 * 1024),
  }).strict()).min(1).max(200),
  mode: z.enum(['project', 'feature']),
}).strict();

/** 路徑不存在時可建立，其他檔案系統錯誤仍須停止。 */
function existing(path: string) {
  return lstat(path).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
}

/** 逐層確認目的父目錄，避免透過工作區內的連結寫到其他位置。 */
async function ensureParents({ root, path }: { root: string; path: string }) {
  let parent = root;
  for (const segment of path.split('/').slice(0, -1)) {
    parent = resolve(parent, segment);
    try { await mkdir(parent); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    if (!(await lstat(parent)).isDirectory() || await realpath(parent) !== parent) throw new Error('目的資料夾不安全');
  }
}

/** 全新骨架先在暫存目錄寫好，功能產生則以獨占方式新增並在失敗時回收本次檔案。 */
export async function writeBlueprint({ workspace, value }: { workspace: string; value: unknown }) {
  const { sessionId, files, mode } = inputSchema.parse(value);
  if (files.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0) > 640 * 1024) throw new Error('藍圖內容過大');
  const root = resolve(await realpath(workspace), sessionId);
  await mkdir(root, { recursive: true });
  if (await realpath(root) !== root) throw new Error('無效的工作區');
  const project = resolve(root, 'project');
  const info = await existing(project);
  if (mode === 'project' && info) throw new Error('專案工作區已存在');
  if (mode === 'feature' && (!info?.isDirectory() || await realpath(project) !== project)) throw new Error('找不到有效的專案工作區');
  const staging = await mkdtemp(resolve(root, '.blueprint-'));
  const created: string[] = [];
  try {
    for (const file of files) {
      const target = resolve(staging, file.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.text, { flag: 'wx' });
    }
    if (mode === 'project') {
      if (await existing(project)) throw new Error('專案工作區已存在');
      await rename(staging, project);
    } else {
      for (const file of files) {
        const target = resolve(project, file.path);
        await ensureParents({ root: project, path: file.path });
        try { await link(resolve(staging, file.path), target); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`已有同名檔案：${file.path}`);
          throw error;
        }
        created.push(target);
      }
    }
    return { files: files.length };
  } catch (error) {
    for (const path of created) await unlink(path);
    throw error;
  } finally { await rm(staging, { recursive: true, force: true }); }
}

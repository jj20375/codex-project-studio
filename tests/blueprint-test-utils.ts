/** @file 藍圖與 runner 測試共用工具：讀取範本資料夾、只建置一次 studio.mjs、建立真實路徑的暫存工作區；只操作暫存資料夾。 */
import { rmSync } from 'node:fs';
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildStudio } from '../packages/studio-kit/build.mjs';

/** 範本檔案：POSIX 相對路徑與文字內容。 */
export interface TreeFile { path: string; text: string }

/** 遞迴讀取資料夾成檔案清單，路徑一律為 POSIX；跳過 .git 與以 exclude 為前綴（整段路徑或其底下）的項目。 @param input 資料夾與要排除的相對路徑前綴。 @returns 依路徑排序的檔案清單。 */
export async function readTree({ dir, exclude = [] }: { dir: string; exclude?: string[] }): Promise<TreeFile[]> {
  const files: TreeFile[] = [];
  /** 遞迴走訪；prefix 為目前資料夾相對於 dir 的路徑。 */
  async function walk(prefix: string): Promise<void> {
    for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.name === '.git' || exclude.some(item => path === item || path.startsWith(`${item}/`))) continue;
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) files.push({ path, text: await readFile(join(dir, path), 'utf8') });
    }
  }
  await walk('');
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** 已建置的 studio.mjs 位置；只建一次，供所有測試共用。 */
let built: Promise<string> | undefined;

/** 把 studio-kit 建到暫存資料夾並設定 STUDIO_BIN（runner 以此找到受信任的 studio.mjs）；受信任的 TypeScript 位置預設為專案根目錄。 @returns studio.mjs 絕對路徑。 */
export function buildTestStudio(): Promise<string> {
  built ??= (async () => {
    const directory = await mkdtemp(join(tmpdir(), 'studio-build-'));
    const { outfile } = await buildStudio({ outfile: join(directory, 'studio.mjs') });
    process.env.STUDIO_BIN = outfile;
    process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR ??= join(import.meta.dirname, '..');
    process.on('exit', () => { rmSync(directory, { recursive: true, force: true }); });
    return outfile;
  })();
  return built;
}

/** 建立實際路徑（已 realpath）的暫存工作區。 @returns 路徑與清除函式。 */
export async function tempWorkspace(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'blueprint-ws-')));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** @file 計算本機檔案服務程式碼的指紋，讓服務發現自己執行的是舊版程式；只讀取本服務自己的原始檔。 */
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

/** 服務的程式檔：入口與 local-files/ 下的模組。改了任何一個都要重啟才會生效。 @param root 工作室根目錄。 @returns 絕對路徑，依名稱排序。 */
export async function serviceSources(root) {
  const directory = resolve(root, 'scripts/local-files');
  const modules = (await readdir(directory)).filter(name => name.endsWith('.mjs')).sort().map(name => resolve(directory, name));
  return [resolve(root, 'scripts/local-files.mjs'), ...modules];
}

/** 以檔名與內容計算指紋；檔案暫時讀不到（例如正在被編輯器替換）時視為與啟動時不同。 @param root 工作室根目錄。 @returns sha256 十六進位字串。 */
export async function serviceFingerprint(root) {
  const hash = createHash('sha256');
  for (const path of await serviceSources(root)) {
    hash.update(path.slice(root.length)).update('\0');
    hash.update(await readFile(path).catch(() => Buffer.from('missing'))).update('\0');
  }
  return hash.digest('hex');
}

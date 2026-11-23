/** @file 唯讀存取工作區內的專案資料夾：驗證實體路徑並只讀普通檔案，不跟隨連結；安全邊界是不得離開 `<workspace>/<id>/project`。 */
import { lstat, open, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve } from 'node:path';

/** 在版本比較中驗證實體專案路徑，拒絕工作區或專案根目錄連結。 @param input 工作區根目錄與聊天 ID。 @returns 專案根目錄的實際路徑。 */
export async function projectRoot({ workspace, id }: { workspace: string; id: string }) {
  const root = resolve(await realpath(workspace), id, 'project');
  if (await realpath(root) !== root || !(await lstat(root)).isDirectory()) throw new Error('找不到有效的專案工作區');
  return root;
}

/** 只讀實體專案下的普通檔案，不解析連結或無限制載入大型檔案。 @param input 專案根目錄與相對路徑。 @returns UTF-8 文字內容。 */
export async function readProjectFile({ root, path }: { root: string; path: string }) {
  const target = resolve(root, path);
  if (!target.startsWith(root + '/') || await realpath(target) !== target) throw new Error('檔案路徑無效');
  const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 768 * 1024) throw new Error('檔案不可讀取或超過檢查大小');
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read({ buffer });
    if (bytesRead !== info.size) throw new Error('檔案大小已變更');
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead));
  } finally { await file.close(); }
}

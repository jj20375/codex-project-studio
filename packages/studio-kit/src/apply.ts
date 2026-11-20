/** @file 依變更清單寫入專案：寫入前確認路徑沒有經過符號連結、要修改的檔案仍是產生清單時的內容；任何一步失敗就還原本次所有變更。訊息只含專案相對路徑。 */
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RecipePlan } from './recipes';

/** 寫入結果。 */
export type ApplyResult = { ok: true } | { ok: false; message: string };

/** 確認專案內路徑的每一層上層資料夾都不是符號連結或檔案；不存在的層級稍後會建立，視為安全。 @param input 專案根目錄與相對路徑。 @returns 是否安全。 */
function safeParents({ root, path }: { root: string; path: string }): boolean {
  let current = root;
  for (const segment of path.split('/').slice(0, -1)) {
    current = join(current, segment);
    let info;
    try {
      info = lstatSync(current);
    } catch {
      return true;
    }
    if (info.isSymbolicLink() || !info.isDirectory()) return false;
  }
  return true;
}

/** 寫入新增與修改；失敗時還原。 @param input 專案根目錄與變更清單。 @returns 寫入結果。 */
export function applyPlan({ root, plan }: { root: string; plan: Pick<RecipePlan, 'create' | 'edits'> }): ApplyResult {
  for (const { path } of [...plan.create, ...plan.edits]) {
    if (!safeParents({ root, path })) return { ok: false, message: `路徑經過符號連結或非資料夾，未寫入任何檔案：${path}` };
  }
  for (const edit of plan.edits) {
    let info;
    try {
      info = lstatSync(join(root, edit.path));
    } catch {
      return { ok: false, message: `要修改的檔案已不存在，未寫入任何檔案：${edit.path}` };
    }
    if (!info.isFile()) return { ok: false, message: `要修改的檔案不是一般檔案，未寫入任何檔案：${edit.path}` };
    let content;
    try {
      content = readFileSync(join(root, edit.path), 'utf8');
    } catch {
      return { ok: false, message: `要修改的檔案無法讀取，未寫入任何檔案：${edit.path}` };
    }
    if (content !== edit.before) return { ok: false, message: `檔案在產生清單後已被修改，未寫入任何檔案：${edit.path}` };
  }
  const createdFiles: string[] = [];
  const createdDirectories: string[] = [];
  const modified: Array<{ path: string; before: string }> = [];
  let current = '';
  try {
    for (const file of plan.create) {
      current = file.path;
      let directory = root;
      for (const segment of file.path.split('/').slice(0, -1)) {
        directory = join(directory, segment);
        try {
          lstatSync(directory);
        } catch {
          mkdirSync(directory);
          createdDirectories.push(directory);
        }
      }
      // 'wx' 開檔成功才代表檔案是本次建立的，立刻登記，之後寫入失敗也能刪除；已存在的檔案會在此拋錯而不會被登記或刪除。
      const descriptor = openSync(join(root, file.path), 'wx');
      createdFiles.push(file.path);
      try {
        writeFileSync(descriptor, file.text);
      } finally {
        closeSync(descriptor);
      }
    }
    for (const edit of plan.edits) {
      current = edit.path;
      modified.push(edit);
      writeFileSync(join(root, edit.path), edit.after);
    }
    return { ok: true };
  } catch {
    /** 無法還原的專案相對路徑。 */
    const failed: string[] = [];
    for (const edit of modified.reverse()) {
      try {
        writeFileSync(join(root, edit.path), edit.before);
      } catch {
        // 寫回失敗時，若內容本來就沒變（例如唯讀檔案根本沒寫成功）仍算已還原。
        let unchanged = false;
        try {
          unchanged = readFileSync(join(root, edit.path), 'utf8') === edit.before;
        } catch {
          unchanged = false;
        }
        if (!unchanged) failed.push(edit.path);
      }
    }
    for (const file of createdFiles.reverse()) {
      try {
        rmSync(join(root, file), { force: true });
      } catch {
        failed.push(file);
      }
    }
    for (const directory of createdDirectories.reverse()) {
      try {
        rmdirSync(directory);
      } catch {
        // 資料夾中有其他檔案時保留。
      }
    }
    if (failed.length > 0) return { ok: false, message: `寫入 ${current} 失敗，部分檔案無法還原：${failed.join('、')}` };
    return { ok: false, message: `寫入 ${current} 失敗，已還原本次所有變更` };
  }
}

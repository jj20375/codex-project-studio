/** @file 依變更清單新增、修改與刪除專案檔案：寫入前確認路徑沒有經過符號連結、要修改與要刪除的檔案仍是產生清單時的內容；任何一步失敗就還原本次所有變更。訊息只含專案相對路徑。 */
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** applyPlan 的輸入：新增、修改與（選填）刪除。 */
export interface ApplyInput {
  /** 要新增的檔案；目標已存在時失敗。 */
  create: Array<{ path: string; text: string }>;
  /** 要修改的檔案與修改前後內容。 */
  edits: Array<{ path: string; before: string; after: string }>;
  /** 要刪除的檔案與產生清單時的內容；刪除前比對，失敗時以此重建。 */
  remove?: Array<{ path: string; before: string }>;
}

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

/** 寫入新增、修改與刪除；失敗時還原（含重建已刪除的檔案）。 @param input 專案根目錄與變更清單。 @returns 寫入結果。 */
export function applyPlan({ root, plan }: { root: string; plan: ApplyInput }): ApplyResult {
  for (const { path } of [...plan.create, ...plan.edits, ...(plan.remove ?? [])]) {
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
  /** 要刪除的檔案在刪除前的權限位元；還原時用來重建原本的權限。 */
  const removeModes = new Map<string, number>();
  for (const item of plan.remove ?? []) {
    let info;
    try {
      info = lstatSync(join(root, item.path));
    } catch {
      return { ok: false, message: `要刪除的檔案已不存在，未寫入任何檔案：${item.path}` };
    }
    if (!info.isFile()) return { ok: false, message: `要刪除的檔案不是一般檔案，未寫入任何檔案：${item.path}` };
    let content;
    try {
      content = readFileSync(join(root, item.path), 'utf8');
    } catch {
      return { ok: false, message: `要刪除的檔案無法讀取，未寫入任何檔案：${item.path}` };
    }
    if (content !== item.before) return { ok: false, message: `檔案在產生清單後已被修改，未寫入任何檔案：${item.path}` };
    removeModes.set(item.path, info.mode & 0o777);
  }
  const createdFiles: string[] = [];
  const createdDirectories: string[] = [];
  const modified: Array<{ path: string; before: string }> = [];
  /** 已刪除的檔案；失敗時依反向順序重建。 */
  const removed: Array<{ path: string; before: string }> = [];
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
    for (const item of plan.remove ?? []) {
      current = item.path;
      rmSync(join(root, item.path));
      removed.push(item);
    }
    return { ok: true };
  } catch {
    /** 無法還原的專案相對路徑。 */
    const failed: string[] = [];
    // 刪除最後才執行，所以還原時最先重建；以 wx 重建，目標若已被別人建立就不覆蓋並列為無法還原。
    for (const item of removed.reverse()) {
      try {
        mkdirSync(dirname(join(root, item.path)), { recursive: true });
        writeFileSync(join(root, item.path), item.before, { flag: 'wx' });
        const mode = removeModes.get(item.path);
        if (mode !== undefined) chmodSync(join(root, item.path), mode);
      } catch {
        failed.push(item.path);
      }
    }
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

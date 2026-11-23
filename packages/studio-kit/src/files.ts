/** @file 找專案根目錄、列出與讀取專案檔案、取得 git 變動清單、從專案載入 TypeScript；不寫入任何檔案，唯一的寫入是 setHooksPath 設定 git 的 core.hooksPath。 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { studioHooksPath } from './git-hook';
import type { HooksPathState, SyncTargetInfo } from './sync';
import type { ReadResult, Skipped, TypeScriptApi } from './types';

/** 超過此大小的檔案不檢查，避免把產物或資料檔讀進記憶體。 */
export const maxFileBytes = 1024 * 1024;
/** 沒有 git 時走訪資料夾預設排除的資料夾名稱（任何層級）。 */
export const defaultExcludes = ['.git', 'node_modules', 'bin', 'obj', 'dist', 'build', '.venv', '__pycache__', '.astro'];

/** 專案檔案清單。 */
export interface FileListing {
  /** 可檢查的檔案，POSIX 相對路徑並排序。 */ files: string[];
  /** 符號連結或過大的檔案。 */ skipped: Skipped[];
  /** 是否以 git 列檔；false 代表改為走訪資料夾。 */ git: boolean;
}

/** 從 start 往上找第一個含 .studio/conventions.json 的資料夾；有 explicit 時只檢查該資料夾。 @param input 起點與 --root 參數。 @returns 專案根目錄或 null。 */
export function findRoot({ start, explicit }: { start: string; explicit?: string }): string | null {
  const hasConventions = (path: string) => existsSync(join(path, '.studio', 'conventions.json'));
  if (explicit) {
    const root = resolve(start, explicit);
    return hasConventions(root) ? root : null;
  }
  let current = resolve(start);
  for (;;) {
    if (hasConventions(current)) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/** 在專案根目錄執行 git；沒有安裝 git、不是 repo 或指令失敗時回傳 null。 @param input 根目錄與參數。 @returns 標準輸出。 */
function git({ root, args }: { root: string; args: string[] }): Buffer | null {
  try {
    return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 });
  } catch {
    return null;
  }
}

/** 拆開 git -z 輸出。 @param output git 輸出。 @returns 路徑清單。 */
const splitNul = (output: Buffer) => output.toString('utf8').split('\0').filter(Boolean);

/** 沒有 git 時遞迴走訪，略過預設排除的資料夾；符號連結也列出，由 listFiles 判定為略過。 @param root 專案根目錄。 @returns 相對路徑。 */
function walk(root: string): string[] {
  const result: string[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = directory ? `${directory}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!defaultExcludes.includes(entry.name)) visit(path);
      } else {
        result.push(path);
      }
    }
  };
  visit('');
  return result;
}

/** 上層資料夾經過符號連結時的略過原因。 */
export const linkedParentReason = '上層資料夾是符號連結';

/** 專案相對路徑的上層資料夾狀態：ok 為每一層都是專案內真實資料夾；missing 為某層不存在或不是資料夾；linked 為某層是符號連結。 */
export type ParentState = 'ok' | 'missing' | 'linked';

/**
 * 建立判斷上層資料夾狀態的函式，依資料夾快取。
 * 原因：git 索引可被竄改成列出 p/secret.txt，而 p 是指向專案外的連結；lstat 只看最後一段，readFileSync 會跟隨中間的連結讀到專案外。
 * 逐層 lstat 比「realpath 在專案內」更嚴格（專案內互相連結的資料夾也算 linked），git 本來就不追蹤連結資料夾底下的檔案，正常專案不受影響。
 * @param input 專案根目錄。
 * @returns 判斷函式；路徑含空段、. 或 .. 時回傳 missing。
 */
export function parentState({ root }: { root: string }): (path: string) => ParentState {
  const cache = new Map<string, ParentState>();
  const check = (directory: string): ParentState => {
    if (directory === '') return 'ok';
    const cached = cache.get(directory);
    if (cached !== undefined) return cached;
    const slash = directory.lastIndexOf('/');
    let state = check(slash < 0 ? '' : directory.slice(0, slash));
    if (state === 'ok') {
      try {
        const info = lstatSync(join(root, directory));
        state = info.isSymbolicLink() ? 'linked' : info.isDirectory() ? 'ok' : 'missing';
      } catch {
        state = 'missing';
      }
    }
    cache.set(directory, state);
    return state;
  };
  return path => {
    const parts = path.split('/');
    if (parts.some(part => part === '' || part === '.' || part === '..')) return 'missing';
    return check(parts.slice(0, -1).join('/'));
  };
}

/** 列出專案檔案：有 git 時遵守 .gitignore 並包含未追蹤檔案，否則走訪資料夾；上層資料夾是符號連結的路徑（例如被竄改的 git 索引列出 p/secret.txt 而 p 連到專案外）一律略過並列入 skipped，上層不存在的索引殘留項目則直接忽略。 @param input 專案根目錄。 @returns 檔案清單。 */
export function listFiles({ root }: { root: string }): FileListing {
  const listed = git({ root, args: ['ls-files', '--cached', '--others', '--exclude-standard', '-z'] });
  const candidates = listed ? [...new Set(splitNul(listed))] : walk(root);
  const files: string[] = [];
  const skipped: Skipped[] = [];
  const parents = parentState({ root });
  for (const path of candidates.sort()) {
    const parent = parents(path);
    if (parent === 'linked') {
      skipped.push({ path, reason: linkedParentReason });
      continue;
    }
    if (parent === 'missing') continue;
    let info;
    try {
      info = lstatSync(join(root, path));
    } catch {
      continue;
    }
    if (info.isSymbolicLink()) skipped.push({ path, reason: '符號連結' });
    else if (!info.isFile()) continue;
    else if (info.size > maxFileBytes) skipped.push({ path, reason: '超過 1 MiB' });
    else files.push(path);
  }
  return { files, skipped, git: listed !== null };
}

/** 建立讀檔函式；含 NUL 位元組的檔案視為二進位檔略過，上層資料夾是符號連結的路徑不讀取（回傳 linkedParentReason），路徑含 . 或 .. 或上層不存在時回傳「無法讀取」。 @param input 專案根目錄。 @returns 讀檔函式。 */
export function createReader({ root }: { root: string }): (path: string) => ReadResult {
  const parents = parentState({ root });
  return path => {
    const parent = parents(path);
    if (parent !== 'ok') return { skip: parent === 'linked' ? linkedParentReason : '無法讀取' };
    let buffer: Buffer;
    try {
      buffer = readFileSync(join(root, path));
    } catch {
      return { skip: '無法讀取' };
    }
    if (buffer.includes(0)) return { skip: '含有二進位內容' };
    return { text: buffer.toString('utf8') };
  };
}

/** 取得相對於專案根目錄的變動檔案：git diff HEAD 加上未追蹤檔案。 @param input 專案根目錄。 @returns 變動清單；no-git 表示不是 git repo，all 表示尚無 HEAD、視為全部檔案，git-error 表示 git 指令失敗、無法確定變動清單（不可當成沒有變動）。 */
export function changedFiles({ root }: { root: string }): string[] | 'no-git' | 'all' | 'git-error' {
  if (!git({ root, args: ['rev-parse', '--is-inside-work-tree'] })) return 'no-git';
  if (!git({ root, args: ['rev-parse', '--verify', '--quiet', 'HEAD'] })) return 'all';
  const diff = git({ root, args: ['diff', '--name-only', '--relative', '-z', 'HEAD'] });
  const untracked = git({ root, args: ['ls-files', '--others', '--exclude-standard', '-z'] });
  if (!diff || !untracked) return 'git-error';
  return [...new Set([...splitNul(diff), ...splitNul(untracked)])].sort();
}

/**
 * 建立從使用者專案載入 TypeScript 的函式，依序嘗試傳入的專案相對資料夾。
 * 若設定環境變數 STUDIO_TRUSTED_TYPESCRIPT_DIR，改只從該受信任位置載入，完全不查專案內的 node_modules；
 * 原因是 runner 會在可寫入的專案資料夾外執行 studio.mjs，專案若放入假的 typescript 不應被載入。
 * 受信任位置找不到時回傳 null，不退回專案；只要變數有設定（即使是空字串）就不退回專案。
 * 受信任位置必須是專案外的絕對路徑，且其祖先路徑不可有專案可寫入的 node_modules，因為 createRequire 會往上層解析；
 * createRequire 仍會參考 NODE_PATH 與 $HOME/.node_modules，所以必須由呼叫端（runner）限縮環境：runner 的 studioEnv 不設定 NODE_PATH，HOME 也是暫存資料夾而非真實家目錄。
 * 環境變數只在建立函式時讀取一次，不是每次呼叫時讀取。
 * @param input 專案根目錄。
 * @returns 載入函式。
 */
export function typeScriptLoader({ root }: { root: string }): (directories: string[]) => TypeScriptApi | null {
  /** 由執行環境指定的受信任位置；設定後（含空字串）完全不查專案內的 node_modules，防止專案放入假的 typescript。 */
  const trusted = process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR;
  return directories => {
    if (trusted !== undefined) {
      try {
        return createRequire(join(trusted, 'noop.js'))('typescript') as TypeScriptApi;
      } catch {
        return null;
      }
    }
    for (const directory of directories) {
      try {
        return createRequire(join(root, directory, 'noop.js'))('typescript') as TypeScriptApi;
      } catch {
        // 這個位置找不到，繼續嘗試下一個。
      }
    }
    return null;
  };
}

/** 列出 git 預設 hook 資料夾中實際使用的 hook（一般檔案與符號連結，排除 .sample），並回報資料夾本身是否為符號連結；設定 core.hooksPath 後它們不會再執行。 @param input 專案根目錄。 @returns hook 名稱與資料夾是否為連結；資料夾不存在時為空且非連結。 */
function existingGitHooks({ root }: { root: string }): { hooks: string[]; linked: boolean } {
  const output = git({ root, args: ['rev-parse', '--git-path', 'hooks'] });
  if (!output) return { hooks: [], linked: false };
  const directory = resolve(root, output.toString('utf8').trim());
  let linked: boolean;
  try {
    linked = lstatSync(directory).isSymbolicLink();
  } catch {
    return { hooks: [], linked: false };
  }
  try {
    const hooks = readdirSync(directory, { withFileTypes: true })
      .filter(entry => (entry.isFile() || entry.isSymbolicLink()) && !entry.name.endsWith('.sample'))
      .map(entry => entry.name)
      .sort();
    return { hooks, linked };
  } catch {
    return { hooks: [], linked };
  }
}

/** 查詢 git core.hooksPath 的狀態。 @param input 專案根目錄。 @returns 狀態：不是 git repo、根目錄不是 repo 頂層、未設定（另分出 .git/hooks 已有 hook 的情況）或目前的值。 */
export function readHooksPath({ root }: { root: string }): HooksPathState {
  const top = git({ root, args: ['rev-parse', '--show-toplevel'] });
  if (!top) return { kind: 'no-git' };
  if (realpathSync(top.toString('utf8').trim()) !== realpathSync(root)) return { kind: 'not-top-level' };
  const value = git({ root, args: ['config', '--get', 'core.hooksPath'] });
  if (value) return { kind: 'value', value: value.toString('utf8').trim() };
  const { hooks, linked } = existingGitHooks({ root });
  return hooks.length || linked ? { kind: 'existing-hooks', hooks, ...(linked ? { linked } : {}) } : { kind: 'unset' };
}

/** 建立查詢 sync 目標檔案系統事實的函式：存在但不是一般檔案的回報原因，CLAUDE.md 符號連結的實際位置與 AGENTS.md 相同時標記為連到 AGENTS.md。只讀取。 @param input 專案根目錄。 @returns 查詢函式。 */
export function syncTargetInspector({ root }: { root: string }): (path: string) => SyncTargetInfo {
  return path => {
    let info;
    try {
      info = lstatSync(join(root, path));
    } catch {
      return { unusable: null, linksToAgents: false };
    }
    if (info.isFile()) return { unusable: null, linksToAgents: false };
    let linksToAgents = false;
    if (info.isSymbolicLink() && path !== 'AGENTS.md') {
      try {
        linksToAgents = realpathSync(join(root, path)) === realpathSync(join(root, 'AGENTS.md'));
      } catch {
        // 連結失效或 AGENTS.md 不存在，視為一般的符號連結。
      }
    }
    return { unusable: '是符號連結或非一般檔案', linksToAgents };
  };
}

/** 把 core.hooksPath 設為 .studio/hooks。 @param input 專案根目錄。 @returns 是否成功。 */
export function setHooksPath({ root }: { root: string }): boolean {
  return git({ root, args: ['config', 'core.hooksPath', studioHooksPath] }) !== null;
}

/** 取得暫存區中的檔案（相對於專案根目錄，不含刪除的檔案）。 @param input 專案根目錄。 @returns 檔案清單；no-git 表示不是 git repo，git-error 表示 git 指令失敗。 */
export function stagedFiles({ root }: { root: string }): string[] | 'no-git' | 'git-error' {
  if (!git({ root, args: ['rev-parse', '--is-inside-work-tree'] })) return 'no-git';
  const staged = git({ root, args: ['diff', '--cached', '--name-only', '--relative', '-z', '--diff-filter=d'] });
  return staged ? splitNul(staged).sort() : 'git-error';
}

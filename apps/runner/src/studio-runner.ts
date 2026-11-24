/** @file 在沙盒外執行映像內受信任的 studio.mjs 與 git；專案資料夾內容一律視為不可信，所以只執行映像內的程式並限縮環境變數。 */
import { execFile } from 'node:child_process';
import { access, lstat, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';

/** 機器可讀的錯誤代碼；API 依此判斷，不比對訊息文字。 */
export type SafeErrorCode = 'stale-digest';

/** 可直接回報給使用者的錯誤；訊息不含路徑、憑證或內部細節，code 讓 API 分辨需要特別處理的情況（目前只有預覽過期）。 */
export class SafeError extends Error {
  /** 錯誤代碼；一般錯誤沒有。 */ readonly code: SafeErrorCode | undefined;
  constructor(message: string, code?: SafeErrorCode) {
    super(message);
    this.code = code;
  }
}

/** 子程序執行結果；code 為 -1 代表逾時、輸出過大或無法啟動。 */
export interface RunResult {
  /** 結束碼。 */
  code: number;
  /** 標準輸出。 */
  stdout: string;
  /** 標準錯誤。 */
  stderr: string;
}

/** 取得 studio.mjs 位置；找不到時明確提示建置方式。 @returns 絕對路徑。 */
export async function studioBinary(): Promise<string> {
  const path = resolve(process.env.STUDIO_BIN ?? '/app/studio/studio.mjs');
  try { await access(path); } catch { throw new SafeError('找不到 studio.mjs，請先建置 studio-kit 並設定 STUDIO_BIN'); }
  return path;
}

/** 子程序專用的環境變數：只含執行所需項目，不含 RUNNER_SECRET、Codex 憑證與 NODE_PATH（Node 解析模組時會參考它）；git 設定一律由此覆寫，不信任專案內 .git/config。 @param input 暫存 HOME。 @returns 環境變數。 */
export function studioEnv({ home, ceiling }: { home: string; ceiling?: string }): NodeJS.ProcessEnv {
  return {
    // git 不可往上找到工作區之外的儲存庫（例如專案的 .git 被刪除後，在開發環境會找到上層的工作室儲存庫）
    ...(ceiling === undefined ? {} : { GIT_CEILING_DIRECTORIES: ceiling }),
    PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: home, NO_COLOR: '1',
    // 空字串視為未設定：studio 對空字串會失敗關閉，不能把它原樣傳下去
    STUDIO_TRUSTED_TYPESCRIPT_DIR: process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR || process.cwd(),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_OPTIONAL_LOCKS: '0',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false',
  };
}

/** 以限縮環境執行指令，結束後清除暫存 HOME。 @param input 指令、參數、工作目錄與逾時。 @returns 結果。 */
export async function runSafe({ command, args, cwd, timeoutMs }: { command: string; args: string[]; cwd: string; timeoutMs: number }): Promise<RunResult> {
  const home = await mkdtemp(resolve(tmpdir(), 'studio-home-'));
  try {
    return await new Promise<RunResult>(done => execFile(command, args, { cwd, env: studioEnv({ home, ceiling: dirname(resolve(cwd)) }), timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => done({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout: String(stdout), stderr: String(stderr) })));
  } finally { await rm(home, { recursive: true, force: true }); }
}

/** upgrade 來源暫存資料夾的名稱前綴；runStudio 只接受 runner 自己以 mkdtemp 在系統暫存資料夾建立的這種資料夾作為 --from。 */
export const upgradeSourcePrefix = 'studio-upgrade-';
/** mkdtemp 產生的完整名稱（前綴加 6 碼）。 */
const upgradeSourceName = /^studio-upgrade-[A-Za-z0-9]{6}$/;
/** 禁止透過 runStudio 使用的旗標：--changed／--staged 會呼叫 git diff（可能執行專案 .git/config 的 filter 驅動）；--allow-downgrade 只給開發者在本機使用，Studio 永遠不降版。 */
const forbiddenFlags = ['--changed', '--staged', '--allow-downgrade'];

/** 驗證 --expect-source：只能出現一次、只能搭配 upgrade、不可用 = 形式，值必須是 64 碼小寫十六進位。 @param args studio 參數。 */
function checkExpectSource(args: string[]): void {
  const positions = args.flatMap((arg, index) => (arg === '--expect-source' || arg.startsWith('--expect-source=') ? [index] : []));
  if (!positions.length) return;
  if (positions.length > 1 || args[positions[0]] !== '--expect-source' || args[0] !== 'upgrade' || !/^[a-f0-9]{64}$/.test(args[positions[0] + 1] ?? '')) throw new SafeError('不允許的 studio 參數');
}

/** 驗證 --from：只能出現一次、只能搭配 upgrade、不可用 --from= 形式，值必須是 realpath(os.tmpdir()) 底下名稱符合 studio-upgrade-XXXXXX 的實際資料夾（存在、不是連結、realpath 等於自身）；避免把主機上任意資料夾當作升級來源。 @param args studio 參數。 */
async function checkUpgradeSource(args: string[]): Promise<void> {
  const positions = args.flatMap((arg, index) => (arg === '--from' || arg.startsWith('--from=') ? [index] : []));
  if (!positions.length) return;
  const reject = new SafeError('不允許的 studio 參數');
  if (positions.length > 1 || args[positions[0]] !== '--from' || args[0] !== 'upgrade') throw reject;
  const value = args[positions[0] + 1];
  const base = await realpath(tmpdir());
  if (!value || dirname(value) !== base || !upgradeSourceName.test(basename(value))) throw reject;
  try {
    const info = await lstat(value);
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(value) !== value) throw reject;
  } catch { throw reject; }
}

/**
 * 執行 studio.mjs 子指令。
 * 安全邊界：這裡只能執行完整的 `check`、`new`（預覽與套用）、`new --list`，以及對 Studio 自己建立的暫存資料夾執行 `lock`／`sync`；
 * `upgrade` 只能以 runner 自建的系統暫存資料夾（studio-upgrade-XXXXXX，realpath 後比對）為 `--from` 來源，且永遠不可帶 `--allow-downgrade`；
 * 絕對不可執行 `check --changed` 或 `check --staged`（會跑 git，可能執行不可信專案 .git/config 的 filter.* 驅動），所以出現這兩個旗標時直接拒絕。
 * @param input 專案根目錄、參數與逾時（預設 60 秒）。
 * @returns 結果。
 */
export async function runStudio({ root, args, timeoutMs = 60_000 }: { root: string; args: string[]; timeoutMs?: number }): Promise<RunResult> {
  if (args.some(arg => forbiddenFlags.some(flag => arg === flag || arg.startsWith(`${flag}=`)))) throw new SafeError('不允許的 studio 參數');
  await checkUpgradeSource(args);
  checkExpectSource(args);
  // studio 的參數解析不限 --root 位置（已實測放在子指令與其他旗標之後可用），因此統一附加在最後
  return runSafe({ command: process.execPath, args: [await studioBinary(), ...args, '--root', root], cwd: root, timeoutMs });
}

/** 解析 --json 輸出；不是合法 JSON 物件時回傳 null。 @param text 標準輸出。 @returns 物件或 null。 */
export function parseJson<T>(text: string): T | null {
  try { const value = JSON.parse(text); return value && typeof value === 'object' ? value as T : null; } catch { return null; }
}

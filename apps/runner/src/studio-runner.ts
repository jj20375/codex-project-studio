/** @file 在沙盒外執行映像內受信任的 studio.mjs 與 git；專案資料夾內容一律視為不可信，所以只執行映像內的程式並限縮環境變數。 */
import { execFile } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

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
export function studioEnv({ home }: { home: string }): NodeJS.ProcessEnv {
  return {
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
    return await new Promise<RunResult>(done => execFile(command, args, { cwd, env: studioEnv({ home }), timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => done({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout: String(stdout), stderr: String(stderr) })));
  } finally { await rm(home, { recursive: true, force: true }); }
}

/** 禁止透過 runStudio 使用的旗標：它們會呼叫 git，而 git 會執行不可信專案 .git/config 內 filter.* 設定的驅動程式。 */
const forbiddenFlags = ['--changed', '--staged'];

/**
 * 執行 studio.mjs 子指令。
 * 安全邊界：這裡只能執行完整的 `check`、`new`（預覽與套用）、`new --list`，以及對 Studio 自己建立的暫存資料夾執行 `lock`／`sync`；
 * 絕對不可執行 `check --changed` 或 `check --staged`（會跑 git，可能執行不可信專案 .git/config 的 filter.* 驅動），所以出現這兩個旗標時直接拒絕。
 * @param input 專案根目錄、參數與逾時（預設 60 秒）。
 * @returns 結果。
 */
export async function runStudio({ root, args, timeoutMs = 60_000 }: { root: string; args: string[]; timeoutMs?: number }): Promise<RunResult> {
  if (args.some(arg => forbiddenFlags.some(flag => arg === flag || arg.startsWith(`${flag}=`)))) throw new SafeError('不允許的 studio 參數');
  // studio 的參數解析不限 --root 位置（已實測放在子指令與其他旗標之後可用），因此統一附加在最後
  return runSafe({ command: process.execPath, args: [await studioBinary(), ...args, '--root', root], cwd: root, timeoutMs });
}

/** 解析 --json 輸出；不是合法 JSON 物件時回傳 null。 @param text 標準輸出。 @returns 物件或 null。 */
export function parseJson<T>(text: string): T | null {
  try { const value = JSON.parse(text); return value && typeof value === 'object' ? value as T : null; } catch { return null; }
}

/** @file studio 指令列：解析參數、讀取規範、呼叫引擎與外部指令並輸出；除 studio lock 寫入 .studio/lock.json 外不寫任何檔案，錯誤訊息不含堆疊（--debug 除外）。 */
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCommands } from './commands';
import { checkProject } from './engine';
import { changedFiles, createReader, findRoot, listFiles, maxFileBytes, typeScriptLoader } from './files';
import { conventionsPath, createLock, lockPath, recipesDirectory } from './lock';
import { buildReport, exitCodeOf, formatText } from './report';
import { parseConventions } from './validation';
import { toolVersion } from './version';

/** 解析後的指令列參數。 */
export interface CliOptions {
  /** 要執行的子指令。 */ command: 'check' | 'lock' | 'version' | 'help';
  /** 只檢查 git 變動的檔案。 */ changed: boolean;
  /** 輸出 JSON 報告。 */ json: boolean;
  /** 是否執行規範宣告的外部指令。 */ commands: boolean;
  /** 工具錯誤時輸出堆疊。 */ debug: boolean;
  /** --root 指定的專案根目錄。 */ root?: string;
}

/** CLI 的輸入輸出，讓測試可以在同一個程序內執行。 */
export interface CliIo {
  /** 目前工作目錄，往上尋找專案根目錄的起點。 */ cwd: string;
  /** 寫出一般輸出。 */ stdout: (text: string) => void;
  /** 寫出錯誤訊息。 */ stderr: (text: string) => void;
  /** 是否輸出色碼。 */ color: boolean;
}

/** 說明文字，包含依賴檢查的已知限制。 */
export const helpText = `用法：node .studio/studio.mjs <指令> [選項]

指令：
  check            檢查專案是否符合 .studio/conventions.json
  lock             記錄規範檔與固定檔的雜湊（由負責人確認規範後執行）

選項：
  --changed        只檢查 git 變動的檔案
  --json           輸出 JSON 報告
  --no-commands    略過規範宣告的外部檢查指令
  --root <path>    指定專案根目錄
  --debug          工具發生錯誤時輸出堆疊
  --version        顯示工具版本

已知限制：C# 未經 using、直接寫完整命名空間的引用，以及以字串拼接的動態 import/require，不會被依賴檢查偵測。
`;

/** 子指令名稱。 */
const commandNames = ['check', 'lock', 'version', 'help'] as const;

/** 解析指令列參數；未知參數或指令回傳錯誤。 @param argv 不含 node 與腳本路徑的參數。 @returns 參數或錯誤。 */
export function parseArgs(argv: readonly string[]): CliOptions | { error: string } {
  const options: CliOptions = { command: 'help', changed: false, json: false, commands: true, debug: false };
  const rest = [...argv];
  let named: string | undefined;
  /** --help、--version 不論出現的位置都優先於子指令，且不受其他旗標組合限制。 */
  let help = false;
  let version = false;
  while (rest.length) {
    const arg = rest.shift() as string;
    if (arg === '--changed') options.changed = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--no-commands') options.commands = false;
    else if (arg === '--debug') options.debug = true;
    else if (arg === '--root') {
      const value = rest.shift();
      if (!value) return { error: '--root 需要指定路徑' };
      options.root = value;
    } else if (arg === '--version') version = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else if (!arg.startsWith('-') && !named) named = arg;
    else return { error: `不認得的參數 ${arg}` };
  }
  if (help || version) return { ...options, command: help ? 'help' : 'version' };
  const command = commandNames.find(name => name === (named ?? 'help'));
  if (!command) return { error: `不認得的指令 ${named}` };
  options.command = command;
  if (command !== 'check' && (options.changed || options.json || !options.commands)) return { error: '--changed、--json、--no-commands 只能搭配 check 使用' };
  return options;
}

/** 讀取可能不存在的檔案。 @param path 絕對路徑。 @returns 文字；不存在時為 null。 */
function readOptional(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** 執行 studio check。 @param input 專案根目錄、參數與輸入輸出。 @returns 結束碼。 */
async function runCheck({ root, options, io }: { root: string; options: CliOptions; io: CliIo }): Promise<number> {
  const conventionsText = readFileSync(join(root, conventionsPath), 'utf8');
  const listing = listFiles({ root });
  let changed: string[] | null = null;
  if (options.changed) {
    const result = changedFiles({ root });
    if (result === 'no-git') {
      io.stderr('--changed 需要 git，這個資料夾不是 git repo\n');
      return 2;
    }
    if (result === 'git-error') {
      io.stderr('無法取得 git 變動清單，請確認 git 可正常執行\n');
      return 2;
    }
    changed = result === 'all' ? listing.files : result;
  }
  const result = checkProject({
    conventionsText,
    lockText: readOptional(join(root, lockPath)),
    files: listing.files,
    skipped: listing.skipped,
    read: createReader({ root }),
    changed,
    loadTypeScript: typeScriptLoader({ root }),
  });
  if (!listing.git) result.notes.unshift('未使用 git，已走訪資料夾並套用預設排除清單');
  const commands = result.conventions && options.commands
    ? await runCommands({ commands: result.conventions.commands, root, changedMode: options.changed })
    : [];
  const report = buildReport({ result, commands, mode: options.changed ? 'changed' : 'full', toolVersion });
  io.stdout(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatText({ report, color: io.color }));
  return exitCodeOf(report);
}

/** 執行 studio lock：規範須合法、固定檔須存在，才寫入 .studio/lock.json。 @param input 專案根目錄與輸入輸出。 @returns 結束碼。 */
function runLock({ root, io }: { root: string; io: CliIo }): number {
  const conventionsText = readFileSync(join(root, conventionsPath), 'utf8');
  const parsed = parseConventions(conventionsText);
  if (!parsed.value) {
    io.stderr(`規範設定錯誤，未產生 lock：\n${parsed.errors.map(error => `  ${error.path}：${error.message}`).join('\n')}\n`);
    return 2;
  }
  const fixedTexts: Record<string, string> = {};
  const missing: string[] = [];
  /** 存在但 check 不會核對內容的固定檔，鎖定它們會讓 lock 與 check 的判斷不一致。 */
  const unusable: string[] = [];
  for (const path of parsed.value.fixed) {
    let info;
    try {
      info = lstatSync(join(root, path));
    } catch {
      missing.push(path);
      continue;
    }
    if (info.isSymbolicLink()) unusable.push(`${path}（符號連結）`);
    else if (!info.isFile()) missing.push(path);
    else if (info.size > maxFileBytes) unusable.push(`${path}（超過 1 MiB）`);
    else {
      try {
        fixedTexts[path] = readFileSync(join(root, path), 'utf8');
      } catch {
        missing.push(path);
      }
    }
  }
  /** 範本檔一併鎖定；列檔時略過的範本（符號連結、過大）無法鎖定。 */
  const listing = listFiles({ root });
  const recipeTexts: Record<string, string> = {};
  const read = createReader({ root });
  for (const path of listing.files) {
    if (!path.startsWith(recipesDirectory)) continue;
    const result = read(path);
    if ('text' in result) recipeTexts[path] = result.text;
    else unusable.push(`${path}（${result.skip}）`);
  }
  for (const entry of listing.skipped) if (entry.path.startsWith(recipesDirectory)) unusable.push(`${entry.path}（${entry.reason}）`);
  if (missing.length) {
    io.stderr(`固定檔不存在，未產生 lock：\n${missing.map(path => `  ${path}`).join('\n')}\n`);
    return 2;
  }
  if (unusable.length) {
    io.stderr(`固定檔或範本檔無法鎖定（check 不會核對符號連結與超過 1 MiB 的檔案），未產生 lock：\n${unusable.map(entry => `  ${entry}`).join('\n')}\n`);
    return 2;
  }
  const lock = createLock({ conventionsText, fixedTexts, recipeTexts, tool: toolVersion, now: new Date() });
  writeFileSync(join(root, lockPath), `${JSON.stringify(lock, null, 2)}\n`);
  io.stdout(`已更新 ${lockPath}：${parsed.value.name} ${parsed.value.version}，固定檔 ${Object.keys(lock.fixed).length} 個、範本檔 ${Object.keys(lock.recipes).length} 個\n`);
  return 0;
}

/** CLI 入口。 @param input 參數與輸入輸出。 @returns 結束碼。 */
export async function main({ argv, io }: { argv: readonly string[]; io: CliIo }): Promise<number> {
  const options = parseArgs(argv);
  if ('error' in options) {
    io.stderr(`${options.error}\n\n${helpText}`);
    return 2;
  }
  if (options.command === 'version') {
    io.stdout(`${toolVersion}\n`);
    return 0;
  }
  if (options.command === 'help') {
    io.stdout(helpText);
    return 0;
  }
  try {
    const root = findRoot({ start: io.cwd, explicit: options.root });
    if (!root) {
      io.stderr('找不到 .studio/conventions.json，請在專案根目錄執行或使用 --root\n');
      return 2;
    }
    return options.command === 'lock' ? runLock({ root, io }) : await runCheck({ root, options, io });
  } catch (error) {
    io.stderr('studio 發生未預期的錯誤，請加上 --debug 重新執行以查看細節\n');
    if (options.debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    return 2;
  }
}

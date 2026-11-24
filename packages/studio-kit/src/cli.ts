/** @file studio 指令列：解析參數、讀取規範、呼叫引擎與外部指令並輸出；除 studio lock 寫入 .studio/lock.json、studio new／sync／upgrade --yes 寫入變更清單中的檔案（sync、upgrade 另設定 git core.hooksPath；upgrade 只寫入 .studio 與 sync 管理的檔案）外不寫任何檔案，錯誤訊息不含堆疊（--debug 除外）。 */
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CliIo, CliOptions } from './cli-types';
import { runCommands } from './commands';
import { checkProject } from './engine';
import { changedFiles, createReader, findRoot, linkedParentReason, listFiles, maxFileBytes, parentState, stagedFiles, syncTargetInspector, typeScriptLoader } from './files';
import { hookNames, runHook, type HookName } from './hook-command';
import { conventionsPath, createLock, lockPath, recipesDirectory } from './lock';
import { runNew } from './new-command';
import { readOptional } from './project-io';
import { buildReport, exitCodeOf, formatText } from './report';
import { runSync } from './sync-command';
import { runUpgrade } from './upgrade-command';
import { parseConventions } from './validation';
import { toolVersion } from './version';

export type { CliIo, CliOptions } from './cli-types';

/** 說明文字，包含依賴檢查的已知限制。 */
export const helpText = `用法：node .studio/studio.mjs <指令> [選項]

指令：
  check            檢查專案是否符合 .studio/conventions.json
  lock             記錄規範檔、固定檔與範本檔的雜湊（由負責人確認規範後執行）
  new              依 .studio/recipes 的範本產生功能骨架（先列出變更，加 --yes 才寫入）
  sync             依規範產生 AGENTS.md／CLAUDE.md 區塊、Claude Code hook 與 pre-commit（先列出變更，加 --yes 才寫入）
  upgrade          依新版藍圖更新 .studio 的規範、功能範本與 studio.mjs（先列出變更，加 --yes 才寫入）
  hook             給 Claude Code 呼叫的自動檢查（claude-post-edit、claude-stop），由 studio sync 設定

選項：
  --changed        只檢查 git 變動的檔案（check）
  --staged         只檢查 git 暫存區的檔案（check，pre-commit 使用）
  --json           輸出 JSON 報告（check、new、sync、upgrade）
  --no-commands    略過規範宣告的外部檢查指令（check）
  --from <path>    來源資料夾，需含 .studio（upgrade）
  --allow-downgrade  允許來源版本不高於專案（upgrade）
  --expect-source <sha256>  來源內容的雜湊；讀到的內容不同就拒絕，供呼叫端確保預覽與套用用的是同一份來源（upgrade）
  --check          只檢查有沒有待升級的變更、不寫入：0 已是最新、1 有待升級、2 錯誤（upgrade）
  --root <path>    指定專案根目錄
  --debug          工具發生錯誤時輸出堆疊
  --version        顯示工具版本

new 的用法：
  new --list                         列出可用範本與參數
  new <範本> <功能名稱> [--參數 值]   預覽變更；功能名稱使用 kebab-case
  加上 --yes 寫入；是非參數用 --x 或 --no-x

upgrade 的用法：
  node <新版>/studio.mjs upgrade --from <範本資料夾>   預覽變更；來源是含 .studio 的資料夾，由新版 studio.mjs 執行
  加上 --yes 寫入；只更新 .studio/（規範、功能範本、studio.mjs、lock）與 sync 管理的檔案，業務程式不會被修改
  規範的規則欄位與功能範本以來源為準；exceptions、variables、ignore 保留專案的（來源新增的變數會補上）
  寫入後會檢查專案，但不會修正程式；專案的 .studio 須已由負責人 lock，否則拒絕
  功能範本整批取代；只差大小寫的改名（例如把 Foo.json 改成 foo.json）會被保守地拒絕，請分兩次升級

已知限制：C# 未經 using、直接寫完整命名空間的引用，以及以字串拼接的動態 import/require，不會被依賴檢查偵測。
--staged 檢查的是工作目錄中的檔案內容，不是暫存區版本。
`;

/** 子指令名稱。 */
const commandNames = ['check', 'lock', 'new', 'sync', 'upgrade', 'hook', 'version', 'help'] as const;

/** 解析指令列參數；未知參數或指令回傳錯誤。new 之後的其他參數保留給範本參數解析。 @param argv 不含 node 與腳本路徑的參數。 @returns 參數或錯誤。 */
export function parseArgs(argv: readonly string[]): CliOptions | { error: string } {
  const options: CliOptions = { command: 'help', changed: false, staged: false, json: false, commands: true, debug: false, yes: false, list: false, newArgs: [], allowDowngrade: false, checkOnly: false };
  const rest = [...argv];
  let named: string | undefined;
  /** --help、--version 不論出現的位置都優先於子指令，且不受其他旗標組合限制。 */
  let help = false;
  let version = false;
  while (rest.length) {
    const arg = rest.shift() as string;
    if (arg === '--changed') options.changed = true;
    else if (arg === '--staged') options.staged = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--no-commands') options.commands = false;
    else if (arg === '--debug') options.debug = true;
    else if (arg === '--yes') options.yes = true;
    else if (arg === '--list') options.list = true;
    /** new 之後的旗標都是範本參數（範本可以有名為 from 的參數），不當成 upgrade 的選項。 */
    else if (arg === '--allow-downgrade' && named !== 'new') options.allowDowngrade = true;
    else if (arg === '--check' && named !== 'new') options.checkOnly = true;
    else if (arg === '--expect-source' && named !== 'new') {
      const value = rest.shift();
      if (!value || !/^[a-f0-9]{64}$/.test(value)) return { error: '--expect-source 需要 64 碼小寫十六進位的雜湊' };
      options.expectSource = value;
    }
    else if (arg === '--from' && named !== 'new') {
      const value = rest.shift();
      if (!value || value.startsWith('-')) return { error: '--from 需要指定來源資料夾' };
      options.from = value;
    }
    else if (arg === '--root') {
      const value = rest.shift();
      if (!value) return { error: '--root 需要指定路徑' };
      options.root = value;
    } else if (arg === '--version') version = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else if (!arg.startsWith('-') && !named) named = arg;
    else if (named === 'hook' && !arg.startsWith('-') && options.hookName === undefined) options.hookName = arg;
    else if (named === 'new') options.newArgs.push(arg);
    else return { error: `不認得的參數 ${arg}` };
  }
  if (help || version) return { ...options, command: help ? 'help' : 'version' };
  const command = commandNames.find(name => name === (named ?? 'help'));
  if (!command) return { error: `不認得的指令 ${named}` };
  options.command = command;
  if (command !== 'check' && (options.changed || !options.commands)) return { error: '--changed、--no-commands 只能搭配 check 使用' };
  if (command !== 'check' && command !== 'new' && command !== 'sync' && command !== 'upgrade' && options.json) return { error: '--json 只能搭配 check、new、sync 或 upgrade 使用' };
  if (command !== 'new' && options.list) return { error: '--list 只能搭配 new 使用' };
  if (command !== 'new' && command !== 'sync' && command !== 'upgrade' && options.yes) return { error: '--yes 只能搭配 new、sync 或 upgrade 使用' };
  if (command !== 'upgrade' && (options.from !== undefined || options.allowDowngrade || options.expectSource !== undefined)) return { error: '--from、--allow-downgrade、--expect-source 只能搭配 upgrade 使用' };
  if (command === 'upgrade' && options.from === undefined) return { error: 'upgrade 需要 --from <範本資料夾>' };
  if (command !== 'upgrade' && options.checkOnly) return { error: '--check 只能搭配 upgrade 使用' };
  if (options.checkOnly && options.yes) return { error: '--check 只檢查不寫入，不能與 --yes 同時使用' };
  if (command !== 'check' && options.staged) return { error: '--staged 只能搭配 check 使用' };
  if (options.staged && options.changed) return { error: '--staged 與 --changed 不可同時使用' };
  if (command === 'hook' && !(hookNames as readonly string[]).includes(options.hookName ?? '')) return { error: `用法：studio hook ${hookNames.join('|')}` };
  return options;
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
  if (options.staged) {
    const staged = stagedFiles({ root });
    if (staged === 'no-git') {
      io.stderr('--staged 需要 git，這個資料夾不是 git repo\n');
      return 2;
    }
    if (staged === 'git-error') {
      io.stderr('無法取得 git 暫存區清單，請確認 git 可正常執行\n');
      return 2;
    }
    changed = staged;
  }
  const result = checkProject({
    conventionsText,
    lockText: readOptional(join(root, lockPath)),
    files: listing.files,
    skipped: listing.skipped,
    read: createReader({ root }),
    changed,
    loadTypeScript: typeScriptLoader({ root }),
    syncTargetInfo: syncTargetInspector({ root }),
  });
  if (!listing.git) result.notes.unshift('未使用 git，已走訪資料夾並套用預設排除清單');
  const commands = result.conventions && options.commands
    ? await runCommands({ commands: result.conventions.commands, root, changedMode: options.changed || options.staged })
    : [];
  const report = buildReport({ result, commands, mode: options.changed || options.staged ? 'changed' : 'full', toolVersion });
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
  const parents = parentState({ root });
  for (const path of parsed.value.fixed) {
    /** 上層資料夾是符號連結時不讀取（lstat 只看最後一段，readFileSync 會跟隨中間的連結讀到專案外）；上層不存在視為缺少。 */
    const parent = parents(path);
    if (parent === 'linked') {
      unusable.push(`${path}（${linkedParentReason}）`);
      continue;
    }
    if (parent === 'missing') {
      missing.push(path);
      continue;
    }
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
    /** hook 由 Claude Code 呼叫，結束碼 2 會擋下 AI；參數錯誤屬工具錯誤，以 1 回報不擋。 */
    return argv[0] === 'hook' ? 1 : 2;
  }
  if (options.command === 'version') {
    io.stdout(`${toolVersion}\n`);
    return 0;
  }
  if (options.command === 'help') {
    io.stdout(helpText);
    return 0;
  }
  if (options.command === 'hook') return runHook({ name: options.hookName as HookName, io, debug: options.debug });
  try {
    const root = findRoot({ start: io.cwd, explicit: options.root });
    if (!root) {
      io.stderr('找不到 .studio/conventions.json，請在專案根目錄執行或使用 --root\n');
      return 2;
    }
    if (options.command === 'lock') return runLock({ root, io });
    if (options.command === 'new') return runNew({ root, options, io });
    if (options.command === 'sync') return runSync({ root, options, io });
    if (options.command === 'upgrade') return runUpgrade({ root, options, io });
    return await runCheck({ root, options, io });
  } catch (error) {
    io.stderr('studio 發生未預期的錯誤，請加上 --debug 重新執行以查看細節\n');
    if (options.debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    return 2;
  }
}

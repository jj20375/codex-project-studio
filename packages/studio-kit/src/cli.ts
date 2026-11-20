/** @file studio 指令列：解析參數、讀取規範、呼叫引擎與外部指令並輸出；除 studio lock 寫入 .studio/lock.json、studio new --yes 寫入變更清單中的檔案外不寫任何檔案，錯誤訊息不含堆疊（--debug 除外）。 */
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyPlan } from './apply';
import { runCommands } from './commands';
import { checkProject } from './engine';
import { changedFiles, createReader, findRoot, listFiles, maxFileBytes, typeScriptLoader, type FileListing } from './files';
import { checkLock, conventionsPath, createLock, lockPath, recipesDirectory } from './lock';
import { nameVariants } from './names';
import { emptyNewReport, exitCodeOfNew, formatNewText, formatRecipeList, newReportFromPlan, type NewReport, type RecipeListEntry } from './new-report';
import { loadRecipe, parseRecipeArgs, planRecipe, projectValues } from './recipes';
import { buildReport, exitCodeOf, formatText } from './report';
import { parseConventions, parseLock, type ConfigError, type Conventions } from './validation';
import { toolVersion } from './version';

/** 解析後的指令列參數。 */
export interface CliOptions {
  /** 要執行的子指令。 */ command: 'check' | 'lock' | 'new' | 'version' | 'help';
  /** 只檢查 git 變動的檔案。 */ changed: boolean;
  /** 輸出 JSON 報告。 */ json: boolean;
  /** 是否執行規範宣告的外部指令。 */ commands: boolean;
  /** 工具錯誤時輸出堆疊。 */ debug: boolean;
  /** --root 指定的專案根目錄。 */ root?: string;
  /** new：確認寫入。 */ yes: boolean;
  /** new：列出範本。 */ list: boolean;
  /** new：範本代號、功能名稱與範本參數，依出現順序保留。 */ newArgs: string[];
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
  lock             記錄規範檔、固定檔與範本檔的雜湊（由負責人確認規範後執行）
  new              依 .studio/recipes 的範本產生功能骨架（先列出變更，加 --yes 才寫入）

選項：
  --changed        只檢查 git 變動的檔案（check）
  --json           輸出 JSON 報告（check、new）
  --no-commands    略過規範宣告的外部檢查指令（check）
  --root <path>    指定專案根目錄
  --debug          工具發生錯誤時輸出堆疊
  --version        顯示工具版本

new 的用法：
  new --list                         列出可用範本與參數
  new <範本> <功能名稱> [--參數 值]   預覽變更；功能名稱使用 kebab-case
  加上 --yes 寫入；是非參數用 --x 或 --no-x

已知限制：C# 未經 using、直接寫完整命名空間的引用，以及以字串拼接的動態 import/require，不會被依賴檢查偵測。
`;

/** 子指令名稱。 */
const commandNames = ['check', 'lock', 'new', 'version', 'help'] as const;

/** 解析指令列參數；未知參數或指令回傳錯誤。new 之後的其他參數保留給範本參數解析。 @param argv 不含 node 與腳本路徑的參數。 @returns 參數或錯誤。 */
export function parseArgs(argv: readonly string[]): CliOptions | { error: string } {
  const options: CliOptions = { command: 'help', changed: false, json: false, commands: true, debug: false, yes: false, list: false, newArgs: [] };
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
    else if (arg === '--yes') options.yes = true;
    else if (arg === '--list') options.list = true;
    else if (arg === '--root') {
      const value = rest.shift();
      if (!value) return { error: '--root 需要指定路徑' };
      options.root = value;
    } else if (arg === '--version') version = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else if (!arg.startsWith('-') && !named) named = arg;
    else if (named === 'new') options.newArgs.push(arg);
    else return { error: `不認得的參數 ${arg}` };
  }
  if (help || version) return { ...options, command: help ? 'help' : 'version' };
  const command = commandNames.find(name => name === (named ?? 'help'));
  if (!command) return { error: `不認得的指令 ${named}` };
  options.command = command;
  if (command !== 'check' && (options.changed || !options.commands)) return { error: '--changed、--no-commands 只能搭配 check 使用' };
  if (command !== 'check' && command !== 'new' && options.json) return { error: '--json 只能搭配 check 或 new 使用' };
  if (command !== 'new' && (options.yes || options.list)) return { error: '--yes、--list 只能搭配 new 使用' };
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

/** 列出有 recipe.json 的範本代號。 @param files 專案檔案清單。 @returns 排序後的範本代號。 */
function recipeIds(files: readonly string[]): string[] {
  return files
    .filter(path => path.startsWith(recipesDirectory))
    .map(path => path.slice(recipesDirectory.length).split('/'))
    .filter(parts => parts.length === 2 && parts[1] === 'recipe.json')
    .map(parts => parts[0])
    .sort();
}

/** 讀取一個範本資料夾的所有檔案，鍵為相對於範本資料夾的路徑。 @param input 專案根目錄、範本代號與檔案清單。 @returns 範本資料夾內容。 */
function readRecipeFiles({ root, id, files }: { root: string; id: string; files: readonly string[] }): Map<string, string> {
  const prefix = `${recipesDirectory}${id}/`;
  return new Map(files.filter(path => path.startsWith(prefix)).map(path => [path.slice(prefix.length), readFileSync(join(root, path), 'utf8')]));
}

/** 確認規範與範本已由負責人 lock；回傳未核准的原因。 @param input 專案根目錄、規範原文與檔案清單。 @returns 錯誤；空陣列代表已核准。 */
function approvalErrors({ root, conventionsText, listing }: { root: string; conventionsText: string; listing: FileListing }): ConfigError[] {
  const lockText = readOptional(join(root, lockPath));
  if (lockText === null) return [{ path: lockPath, message: '尚未建立 .studio/lock.json，請由負責人確認規範後執行 studio lock' }];
  const parsedLock = parseLock(lockText);
  if (!parsedLock.value) return parsedLock.errors;
  const read = createReader({ root });
  const recipes = new Map<string, string>();
  for (const path of listing.files) {
    if (!path.startsWith(recipesDirectory)) continue;
    const result = read(path);
    if ('text' in result) recipes.set(path, result.text);
  }
  return checkLock({ conventionsText, lock: parsedLock.value, recipes }).map(finding => ({ path: finding.path, message: finding.message }));
}

/** 讀取專案內的一般檔案；不存在、符號連結或非一般檔案回傳 null。 @param input 專案根目錄與相對路徑。 @returns 檔案文字或 null。 */
function readRegularFile({ root, path }: { root: string; path: string }): string | null {
  try {
    if (!lstatSync(join(root, path)).isFile()) return null;
    return readFileSync(join(root, path), 'utf8');
  } catch {
    return null;
  }
}

/** 判斷專案內路徑是否已存在（含符號連結與資料夾）。 @param input 專案根目錄與相對路徑。 @returns 是否存在。 */
function pathExists({ root, path }: { root: string; path: string }): boolean {
  try {
    lstatSync(join(root, path));
    return true;
  } catch {
    return false;
  }
}

/** 執行 new --list。 @param input 專案根目錄、規範、檔案清單、參數與輸入輸出。 @returns 結束碼。 */
function runList({ root, conventions, listing, options, io }: { root: string; conventions: Conventions; listing: FileListing; options: CliOptions; io: CliIo }): number {
  const entries: RecipeListEntry[] = [];
  const errors: ConfigError[] = [];
  for (const id of recipeIds(listing.files)) {
    const loaded = loadRecipe({ id, files: readRecipeFiles({ root, id, files: listing.files }), conventions });
    if (loaded.value) {
      const { recipe } = loaded.value;
      entries.push({ id: recipe.id, name: recipe.name, description: recipe.description, params: recipe.params });
    } else {
      errors.push(...loaded.errors.map(error => ({ path: `${id}/${error.path}`, message: error.message })));
    }
  }
  io.stdout(options.json ? `${JSON.stringify({ recipes: entries, errors }, null, 2)}\n` : formatRecipeList({ entries, errors }));
  return errors.length ? 2 : 0;
}

/** 執行 studio new 的主要流程；讀取、規劃與寫入後檢查的非預期例外由呼叫端處理。 @param input 專案根目錄、參數、輸入輸出、輸出函式與寫入完成的回報函式。 @returns 結束碼。 */
function executeNew({ root, options, io, emit, markWritten }: { root: string; options: CliOptions; io: CliIo; emit: (report: NewReport) => number; markWritten: (report: NewReport) => void }): number {
  const fail = (errors: ConfigError[]) => emit(emptyNewReport(errors));
  const conventionsText = readFileSync(join(root, conventionsPath), 'utf8');
  const parsed = parseConventions(conventionsText);
  if (!parsed.value) return fail(parsed.errors);
  const conventions = parsed.value;
  const listing = listFiles({ root });
  const unapproved = approvalErrors({ root, conventionsText, listing });
  if (unapproved.length) return fail(unapproved);
  if (options.list) return runList({ root, conventions, listing, options, io });

  const [id, name, ...rest] = options.newArgs;
  if (!id || id.startsWith('--') || !name || name.startsWith('--')) {
    return fail([{ path: '(參數)', message: '用法：studio new <範本> <功能名稱> [--參數 值]…；可用 studio new --list 查看範本' }]);
  }
  const available = recipeIds(listing.files);
  if (!available.includes(id)) return fail([{ path: '(參數)', message: `找不到範本 ${id}，可用範本：${available.join('、') || '（無）'}` }]);
  const loaded = loadRecipe({ id, files: readRecipeFiles({ root, id, files: listing.files }), conventions });
  if (!loaded.value) return fail(loaded.errors);
  const names = nameVariants(name);
  if (!names) return fail([{ path: '(功能名稱)', message: '功能名稱須為 kebab-case（小寫英數字與連字號，1–64 字），例如 customer-orders' }]);
  const project = projectValues(conventions);
  const params = parseRecipeArgs({ recipe: loaded.value.recipe, args: rest, names, project });
  if (!params.value) return fail(params.errors);
  const planned = planRecipe({
    loaded: loaded.value, names, params: params.value, project,
    exists: path => pathExists({ root, path }),
    readText: path => readRegularFile({ root, path }),
  });
  if (!planned.value) return fail(planned.errors);
  const plan = planned.value;
  const report = newReportFromPlan({ recipe: loaded.value.recipe, name, params: params.value, plan });
  if (!options.yes || plan.conflicts.length) return emit(report);

  const applied = applyPlan({ root, plan });
  if (!applied.ok) return emit({ ...report, errors: [{ path: '(寫入)', message: applied.message }] });
  /** 檔案已在磁碟上，之後即使檢查拋出例外，也要讓呼叫端能回報已寫入的內容。 */
  markWritten({ ...report, applied: true });
  const touched = [...plan.create.map(file => file.path), ...plan.edits.map(edit => edit.path)];
  const after = listFiles({ root });
  const result = checkProject({
    conventionsText,
    lockText: readOptional(join(root, lockPath)),
    files: after.files,
    skipped: after.skipped,
    read: createReader({ root }),
    changed: touched,
    loadTypeScript: typeScriptLoader({ root }),
  });
  return emit({ ...report, applied: true, check: buildReport({ result, commands: [], mode: 'changed', toolVersion }) });
}

/** 執行 studio new：確認核准、載入範本、解析參數、產生變更清單，加 --yes 時寫入並檢查；讀取或檢查拋出例外時仍以報告回報，不讓 --json 輸出為空。 @param input 專案根目錄、參數與輸入輸出。 @returns 結束碼。 */
function runNew({ root, options, io }: { root: string; options: CliOptions; io: CliIo }): number {
  const emit = (report: NewReport) => {
    /** new --list 一律輸出 { recipes, errors }（--json）或範本清單；提前失敗時 recipes 為空。 */
    if (options.list) {
      io.stdout(options.json ? `${JSON.stringify({ recipes: [], errors: report.errors }, null, 2)}\n` : formatRecipeList({ entries: [], errors: report.errors }));
      return exitCodeOfNew({ report, yes: false });
    }
    io.stdout(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatNewText({ report, color: io.color }));
    return exitCodeOfNew({ report, yes: options.yes });
  };
  /** 已寫入磁碟的回報；非 null 代表例外發生在寫入之後。 */
  let written: NewReport | null = null;
  try {
    return executeNew({ root, options, io, emit, markWritten: report => { written = report; } });
  } catch (error) {
    if (options.debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    if (written) return emit({ ...(written as NewReport), errors: [{ path: '(檢查)', message: '檔案已寫入，但寫入後檢查失敗；請執行 studio check 確認' }] });
    return emit(emptyNewReport([{ path: '(讀取)', message: '讀取範本或專案檔案失敗' }]));
  }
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
    if (options.command === 'lock') return runLock({ root, io });
    if (options.command === 'new') return runNew({ root, options, io });
    return await runCheck({ root, options, io });
  } catch (error) {
    io.stderr('studio 發生未預期的錯誤，請加上 --debug 重新執行以查看細節\n');
    if (options.debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    return 2;
  }
}

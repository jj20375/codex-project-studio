/** @file studio upgrade 子指令：確認執行中的是打包後的 studio.mjs、專案 .studio 已核准、來源合法後，算出 .studio、sync 目標與來源提供的固定檔的變更清單；加 --yes 時以單一 applyPlan 寫入、補上 hook 設定並完整檢查（不執行外部指令）。只寫入 .studio、sync 管理的檔案與新規範宣告且由來源提供的固定檔，訊息只含相對路徑。 */
import { lstatSync, readFileSync, rmdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { applyPlan } from './apply';
import { claudeSettingsPath } from './claude-settings';
import type { CliIo, CliOptions } from './cli-types';
import { checkProject } from './engine';
import { createReader, linkedParentReason, listFiles, maxFileBytes, parentState, readHooksPath, syncTargetInspector, typeScriptLoader } from './files';
import { conventionsPath, hashText, lockPath, recipesDirectory } from './lock';
import { approvalErrors, readOptional, readRegularFile } from './project-io';
import { loadAllRecipes } from './recipes';
import { buildReport } from './report';
import { finishSync, flagMissingExecBit } from './sync-command';
import { planSync } from './sync';
import { emptyUpgradeReport, exitCodeOfUpgrade, exitCodeOfUpgradeCheck, formatUpgradeText, type UpgradeFileChange, type UpgradeReport } from './upgrade-report';
import { binaryVersion, canonicalJson, caseDuplicates, compareVersions, diffRecipes, isJsonObject, mergeConventions, sameLock, studioBinaryPath, unsafeKeyErrors, upgradeLock, upgradePathErrors } from './upgrade';
import { isFixedSourcePath, readRecipeTree, readUpgradeSource, sourceDigest } from './upgrade-source';
import { parseConventions, parseLock, type ConfigError } from './validation';
import { toolVersion } from './version';

/** studio.mjs（執行中與專案現有）的大小上限。 */
const maxBinaryBytes = 8 * 1024 * 1024;
/** 不是打包後的 studio.mjs 時的訊息。 */
const notBundledMessage = '目前執行的不是打包後的 studio.mjs，無法安裝到專案；請以 node <新版>/studio.mjs upgrade 執行';
/** 一次最多顯示的錯誤數；超出的以一行摘要代替，避免龐大或惡意的資料產生巨量輸出。 */
const maxDisplayedErrors = 20;
/** 升級可寫入、但不在 .studio/ 底下的路徑：只有 sync 管理的 AI 規則文件與 Claude Code 設定。 */
const syncManagedPaths: readonly string[] = ['AGENTS.md', 'CLAUDE.md', claudeSettingsPath];
/** 專案中 .studio 資料夾。 */
const studioDirectory = '.studio';

/** 依路徑（UTF-16 順序）排序的比較函式，讓輸出與平台語系無關。 */
function byPath(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 去掉開頭的 BOM 後解析 JSON；格式錯誤回傳 undefined（與 parseConventions 相同的 BOM 處理）。 @param text JSON 原文。 @returns 解析結果或 undefined。 */
function parseRawJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return undefined;
  }
}

/** 驗證升級將寫入的所有路徑：.studio/ 底下的路徑須通過 upgradePathErrors（相對路徑、安全字元、不含 .git 開頭、不可只差大小寫）；其餘只允許 sync 管理的固定檔案，以及 fixed 列出的固定檔（須通過 isFixedSourcePath）。包含在新增、修改與刪除中，任何一條不合法就整體拒絕；所有路徑之間也不可只差大小寫。 @param input 專案相對路徑清單與允許寫入的固定檔。 @returns 錯誤；空陣列代表全部安全。 */
export function upgradeWriteErrors({ paths, fixed = [] }: { paths: readonly string[]; fixed?: readonly string[] }): ConfigError[] {
  const inside = paths.filter(path => path.startsWith(`${studioDirectory}/`));
  const outside = paths.filter(path => !path.startsWith(`${studioDirectory}/`) && !syncManagedPaths.includes(path));
  const outsideErrors = outside.filter(path => !fixed.includes(path) || !isFixedSourcePath(path)).map(path => ({ path, message: '升級不可寫入此路徑' }));
  const duplicates = caseDuplicates({ paths: [...inside, ...paths.filter(path => !path.startsWith(`${studioDirectory}/`))] })
    .filter(path => !inside.includes(path))
    .map(path => ({ path, message: '此路徑與其他檔案只差大小寫，不分大小寫的檔案系統上會互相覆蓋' }));
  return [...upgradePathErrors({ paths: inside }), ...outsideErrors, ...duplicates];
}

/** 刪除範本檔後，往上移除 .studio/recipes 底下變空的資料夾；非空或失敗即停止，不影響結果。 @param input 專案根目錄與已刪除的檔案路徑。 */
function pruneEmptyDirectories({ root, paths }: { root: string; paths: string[] }): void {
  for (const path of paths) {
    let directory = path.slice(0, path.lastIndexOf('/'));
    while (directory.startsWith(recipesDirectory)) {
      try { rmdirSync(join(root, directory)); } catch { break; }
      directory = directory.slice(0, directory.lastIndexOf('/'));
    }
  }
}

/** 新加入的固定檔在專案中的狀態：可鎖定的文字、不存在，或存在但 check 不會核對（無法鎖定，原因給使用者）。 */
type FixedState = { text: string } | { missing: true } | { unusable: string };

/** 讀取新加入的固定檔，狀態判斷與 studio lock 一致：上層資料夾是符號連結、符號連結、超過 1 MiB 都無法鎖定；另外含 NUL 的二進位檔 check 不會核對，也算無法鎖定。不存在或不是一般檔案視為不存在。 @param input 專案根目錄與專案相對路徑。 @returns 狀態。 */
function fixedState({ root, path }: { root: string; path: string }): FixedState {
  const parent = parentState({ root })(path);
  if (parent === 'linked') return { unusable: linkedParentReason };
  if (parent === 'missing') return { missing: true };
  let info;
  try { info = lstatSync(join(root, path)); } catch { return { missing: true }; }
  if (info.isSymbolicLink()) return { unusable: '符號連結' };
  if (!info.isFile()) return { missing: true };
  if (info.size > maxFileBytes) return { unusable: '超過 1 MiB' };
  let buffer;
  try { buffer = readFileSync(join(root, path)); } catch { return { missing: true }; }
  if (buffer.includes(0)) return { unusable: '含有二進位內容' };
  return { text: buffer.toString('utf8') };
}

/** 專案內存在、但不是一般檔案的 .studio 檔案；不存在不算（缺少 lock 由核准檢查說明）。 @param input 專案根目錄與專案相對路徑。 @returns 是否存在但不是一般檔案。 */
function existsButNotRegular({ root, path }: { root: string; path: string }): boolean {
  try { return !lstatSync(join(root, path)).isFile(); } catch { return false; }
}

/** 固定檔的寫入計畫。 */
interface FixedPlan {
  /** 專案沒有、由來源新增的固定檔。 */ create: Array<{ path: string; text: string }>;
  /** 未被改動、更新為來源內容的固定檔。 */ edits: Array<{ path: string; before: string; after: string }>;
  /** 寫入後內容（含內容已相同、只需以來源內容鎖定的固定檔），交給 upgradeLock。 */ written: Record<string, string>;
  /** 拒絕原因；非空時整體不寫入。 */ errors: ConfigError[];
}

/** 規劃來源提供的固定檔：只處理新規範 fixed 宣告、來源有提供內容且通過 isFixedSourcePath 的路徑。專案沒有該檔就新增；內容已相同只需鎖定；舊 lock 有紀錄且專案內容與之相符就更新；被改動過、原本不是固定檔的同名檔案、連結、過大、二進位或不是一般檔案一律拒絕。 @param input 專案根目錄、新規範的 fixed、來源固定檔與舊 lock 的固定檔雜湊。 @returns 寫入計畫。 */
function planFixedFiles({ root, conventionsFixed, source, previous }: {
  root: string; conventionsFixed: readonly string[]; source: ReadonlyMap<string, string>; previous: Readonly<Record<string, string>>;
}): FixedPlan {
  const plan: FixedPlan = { create: [], edits: [], written: {}, errors: [] };
  /** 以 defineProperty 加入，避免路徑為 __proto__ 時改寫原型。 */
  const write = (path: string, text: string) => Object.defineProperty(plan.written, path, { value: text, enumerable: true, writable: true, configurable: true });
  for (const path of conventionsFixed) {
    const text = source.get(path);
    if (text === undefined || !isFixedSourcePath(path)) continue;
    let info;
    try { info = lstatSync(join(root, path)); } catch { info = null; }
    if (info && !info.isFile() && !info.isSymbolicLink()) { plan.errors.push({ path, message: '專案的此路徑不是一般檔案，無法寫入藍圖固定檔；請先處理後再升級' }); continue; }
    const state = fixedState({ root, path });
    if ('unusable' in state) { plan.errors.push({ path, message: `藍圖固定檔無法寫入（${state.unusable}）；請先處理後再升級` }); continue; }
    if ('missing' in state) { plan.create.push({ path, text }); write(path, text); continue; }
    if (state.text === text) { write(path, text); continue; }
    if (!Object.hasOwn(previous, path)) { plan.errors.push({ path, message: '專案已有同名檔案，內容與藍圖固定檔不同；請先改名或移除後再升級' }); continue; }
    if (hashText(state.text) !== previous[path]) { plan.errors.push({ path, message: '固定檔已被修改（與 lock 不符），無法更新為新版；請先還原後再升級' }); continue; }
    plan.edits.push({ path, before: state.text, after: text });
    write(path, text);
  }
  return plan;
}

/** 執行 studio upgrade 的主要流程；讀取、規劃與寫入後檢查的非預期例外由呼叫端處理。 @param input 專案根目錄、參數、輸入輸出、輸出函式與寫入完成的回報函式。 @returns 結束碼。 */
function executeUpgrade({ root, options, io, emit, markWritten }: { root: string; options: CliOptions; io: CliIo; emit: (report: UpgradeReport) => number; markWritten: (report: UpgradeReport) => void }): number {
  /** 以已知的專案與來源規範資訊回報錯誤；錯誤最多顯示 maxDisplayedErrors 筆。 */
  const fail = (errors: ConfigError[], partial: { from?: UpgradeReport['from']; to?: UpgradeReport['to'] } = {}) => {
    const shown = errors.length > maxDisplayedErrors
      ? [...errors.slice(0, maxDisplayedErrors), { path: '(其他)', message: `還有 ${errors.length - maxDisplayedErrors} 個錯誤未列出，請先修正以上項目` }]
      : errors;
    return emit({ ...emptyUpgradeReport({ errors: shown, toolVersion }), from: partial.from ?? null, to: partial.to ?? null });
  };

  // 1. 執行中的 studio.mjs：只有打包後的檔案才能安裝到專案。
  let binaryText: string | null = null;
  try {
    if (io.binaryPath !== undefined && statSync(io.binaryPath).isFile() && statSync(io.binaryPath).size <= maxBinaryBytes) binaryText = readFileSync(io.binaryPath, 'utf8');
  } catch {
    binaryText = null;
  }
  if (binaryText === null || binaryVersion(binaryText) === null) return fail([{ path: '(studio.mjs)', message: notBundledMessage }]);
  const runningText = binaryText;

  // 2. 專案：.studio 本身不可是連結（readRecipeTree 與讀檔都會經過它），規範須合法且已核准。
  let studioInfo;
  try { studioInfo = lstatSync(join(root, studioDirectory)); } catch { return fail([{ path: studioDirectory, message: '專案的 .studio 是符號連結或不是資料夾，請先修正後再升級' }]); }
  if (studioInfo.isSymbolicLink() || !studioInfo.isDirectory()) return fail([{ path: studioDirectory, message: '專案的 .studio 是符號連結或不是資料夾，請先修正後再升級' }]);
  for (const path of [conventionsPath, lockPath]) {
    if (existsButNotRegular({ root, path })) return fail([{ path, message: '專案的此檔案不是一般檔案，請先修正後再升級' }]);
  }
  const projectText = readFileSync(join(root, conventionsPath), 'utf8');
  const projectParsed = parseConventions(projectText);
  if (!projectParsed.value) return fail(projectParsed.errors);
  const from = { name: projectParsed.value.name, version: projectParsed.value.version };
  const projectRaw = parseRawJson(projectText);
  if (!isJsonObject(projectRaw)) return fail([{ path: conventionsPath, message: '專案的規範不是合法的 JSON 物件' }], { from });
  const projectUnsafe = unsafeKeyErrors({ value: projectRaw, label: '專案' });
  if (projectUnsafe.length) return fail(projectUnsafe, { from });
  const listing = listFiles({ root });
  const unapproved = approvalErrors({ root, conventionsText: projectText, listing });
  if (unapproved.length) {
    return fail([{ path: studioDirectory, message: '專案的 .studio 與 lock.json 不一致（有未經核准的修改），請由負責人確認並執行 studio lock 後再升級' }, ...unapproved], { from });
  }
  /** 核准檢查已確認 lock.json 存在且合法。 */
  const previousLockText = readFileSync(join(root, lockPath), 'utf8');
  const previousLock = parseLock(previousLockText).value;
  if (!previousLock) return fail([{ path: lockPath, message: 'lock.json 無法讀取，請由負責人重新執行 studio lock' }], { from });

  // 3. 來源。
  const sourceRead = readUpgradeSource({ from: resolve(io.cwd, options.from as string) });
  if (!sourceRead.value) return fail(sourceRead.errors, { from });
  const source = sourceRead.value;
  // 來源只讀這一次、之後都用記憶體內的內容：在這裡核對雜湊，就保證寫入的正是呼叫端確認過的那份來源
  if (options.expectSource !== undefined && sourceDigest(source) !== options.expectSource) {
    return fail([{ path: '(來源)', message: '來源內容與指定的雜湊不同（預覽後來源被改動？），未寫入任何檔案；請重新預覽' }], { from });
  }

  // 4. 合併規範：以 JSON 原文合併，再驗證合併結果；名稱不同代表不是同一套藍圖。
  const sourceRaw = parseRawJson(source.conventionsText);
  if (!isJsonObject(sourceRaw)) return fail([{ path: '來源 conventions.json', message: '不是合法的 JSON 物件' }], { from });
  const sourceUnsafe = unsafeKeyErrors({ value: sourceRaw, label: '來源' });
  if (sourceUnsafe.length) return fail(sourceUnsafe, { from });
  const merged = mergeConventions({ project: projectRaw, source: sourceRaw });
  const mergedParsed = parseConventions(merged.text);
  if (!mergedParsed.value) return fail(mergedParsed.errors.map(error => ({ path: `來源 conventions.json:${error.path}`, message: error.message })), { from });
  const conventions = mergedParsed.value;
  const to = { name: conventions.name, version: conventions.version };
  if (to.name !== from.name) {
    return fail([{ path: '來源 conventions.json:name', message: `來源規範名稱 ${to.name} 與專案的 ${from.name} 不同，不是同一套藍圖，未升級任何檔案` }], { from, to });
  }

  // 5. 以合併後的規範載入來源的全部範本。
  const loaded = loadAllRecipes({ files: source.recipes, conventions });
  if (loaded.errors.length) return fail(loaded.errors.map(error => ({ path: `來源 recipes/${error.path}`, message: error.message })), { from, to });

  // 6. 專案現有範本：來源沒有 recipes 資料夾時，專案的範本全部會被移除（報告與 notes 都會明說）。
  const projectRecipes = readRecipeTree({ base: root, label: '專案' });
  if (projectRecipes.errors.length) return fail(projectRecipes.errors, { from, to });
  const recipes = diffRecipes({ project: projectRecipes.files, source: source.recipes });
  const conventionsChanged = canonicalJson(projectRaw) !== canonicalJson(merged.value);
  /** 來源固定檔與專案目前內容不同（含專案沒有）；只用於版本閘門，實際寫入由第 10 步判斷。 */
  const fixedChanged = conventions.fixed.some(path => source.fixed.has(path) && readRegularFile({ root, path }) !== source.fixed.get(path));
  const governanceChanged = conventionsChanged || fixedChanged || recipes.create.length > 0 || recipes.edits.length > 0 || recipes.remove.length > 0;

  // 7. 版本閘門。
  if (!options.allowDowngrade) {
    const order = compareVersions(to.version, from.version);
    if (order < 0) {
      return fail([{ path: '來源 conventions.json:version', message: `來源版本 ${to.version} 低於專案目前的 ${from.version}；確定要降版請加上 --allow-downgrade` }], { from, to });
    }
    if (order === 0 && governanceChanged) {
      return fail([{ path: '來源 conventions.json:version', message: `來源版本 ${to.version} 與專案相同，但規範或功能範本內容不同；請提高來源的 version，或加上 --allow-downgrade 強制套用` }], { from, to });
    }
  }

  // 8. studio.mjs：不存在則新增；存在但不是一般檔案或過大則拒絕。
  const studioCreate: Array<{ path: string; text: string }> = [];
  const studioEdit: Array<{ path: string; before: string; after: string }> = [];
  let currentBinary: string | null = null;
  let binaryInfo;
  try { binaryInfo = lstatSync(join(root, studioBinaryPath)); } catch { binaryInfo = null; }
  if (binaryInfo === null) studioCreate.push({ path: studioBinaryPath, text: runningText });
  else {
    if (!binaryInfo.isFile() || binaryInfo.size > maxBinaryBytes) return fail([{ path: studioBinaryPath, message: '專案的 studio.mjs 不是一般檔案，請先移除後再升級' }], { from, to });
    currentBinary = readFileSync(join(root, studioBinaryPath), 'utf8');
    if (currentBinary !== runningText) studioEdit.push({ path: studioBinaryPath, before: currentBinary, after: runningText });
  }

  // 9. sync：依合併後的規範與來源範本重新產生 AI 規則文件與 hook 設定。
  const sync = planSync({
    conventions,
    recipes: loaded.recipes.map(item => item.recipe),
    readText: path => readRegularFile({ root, path }),
    hooksPath: readHooksPath({ root }),
    targetInfo: syncTargetInspector({ root }),
  });
  if (sync) flagMissingExecBit({ root, plan: sync });

  // 10. 固定檔：來源提供內容的固定檔屬於藍圖，專案沒有就新增；專案的內容與舊 lock 相符（未被改動）就更新成新版；被改動過或原本不是固定檔的同名檔案一律拒絕，不覆蓋專案內容。
  const fixedPlan = planFixedFiles({ root, conventionsFixed: conventions.fixed, source: source.fixed, previous: previousLock.fixed });
  if (fixedPlan.errors.length) return fail(fixedPlan.errors, { from, to });

  // 11. lock：以實際會寫入磁碟的規範文字計算（規範語意沒變就保留專案原文）；由來源寫入的固定檔依新內容鎖定，其餘仍為固定檔的路徑沿用舊雜湊。
  const conventionsText = conventionsChanged ? merged.text : projectText;
  /** 新加入的固定檔的讀取結果，用來分辨不存在與無法鎖定。 */
  const fixedStates = new Map<string, FixedState>();
  const locked = upgradeLock({
    conventionsText,
    recipeTexts: Object.fromEntries(source.recipes),
    fixed: conventions.fixed,
    previous: previousLock,
    written: fixedPlan.written,
    readFixed: path => {
      const state = fixedState({ root, path });
      fixedStates.set(path, state);
      return 'text' in state ? state.text : null;
    },
    tool: toolVersion,
    now: new Date(),
  });
  /** 與 studio lock 相同：存在但 check 不會核對的固定檔（連結、過大、二進位）不能鎖定，整體拒絕，避免 lock 與 check 的判斷不一致。 */
  const unusableFixed: ConfigError[] = [];
  for (const path of locked.missing) {
    const state = fixedStates.get(path);
    if (state && 'unusable' in state) unusableFixed.push({ path, message: `新加入的固定檔無法鎖定（${state.unusable}）；check 不會核對這類檔案，請先處理後再升級` });
  }
  if (unusableFixed.length) return fail(unusableFixed, { from, to });
  const lockNotes = [
    ...locked.newlyLocked.map(path => `新加入的固定檔 ${path} 以專案目前內容鎖定`),
    ...locked.missing.map(path => `新加入的固定檔 ${path} 不存在或無法核對，未鎖定；檢查會回報此問題`),
  ];
  const lockEdit: Array<{ path: string; before: string; after: string }> = [];
  if (!sameLock(locked.lock, previousLock)) lockEdit.push({ path: lockPath, before: previousLockText, after: `${JSON.stringify(locked.lock, null, 2)}\n` });

  // 12. 組成清單與報告；寫入前驗證每一條路徑。
  const conventionsEdit = conventionsChanged ? [{ path: conventionsPath, before: projectText, after: merged.text }] : [];
  const create = [...recipes.create, ...fixedPlan.create, ...studioCreate, ...(sync?.create ?? [])];
  const edits = [...conventionsEdit, ...recipes.edits, ...fixedPlan.edits, ...studioEdit, ...(sync?.edits ?? []), ...lockEdit];
  const remove = recipes.remove;
  const fixedWrites = Object.keys(fixedPlan.written);
  const pathErrors = upgradeWriteErrors({ paths: [...create, ...edits, ...remove].map(item => item.path), fixed: fixedWrites });
  if (pathErrors.length) return fail(pathErrors, { from, to });
  // 預覽就要擋下經過符號連結的寫入目標（例如 .claude 是連結）：否則預覽顯示「新增」、確認套用時才被 applyPlan 拒絕
  const stateOf = parentState({ root });
  const linkedErrors = [...create, ...edits, ...remove].map(item => item.path).filter(path => stateOf(path) === 'linked')
    .map(path => ({ path, message: `${linkedParentReason}，無法寫入；請先處理該連結再升級` }));
  if (linkedErrors.length) return fail(linkedErrors, { from, to });
  const kindOf = (path: string): UpgradeFileChange['kind'] => path === studioBinaryPath ? 'studio' : path === conventionsPath ? 'conventions' : path === lockPath ? 'lock'
    : path.startsWith(recipesDirectory) ? 'recipe' : fixedWrites.includes(path) ? 'fixed' : 'sync';
  const files: UpgradeFileChange[] = [
    ...create.map(file => ({ path: file.path, action: 'create' as const, kind: kindOf(file.path), sha256: hashText(file.text) })),
    ...edits.map(edit => ({ path: edit.path, action: 'update' as const, kind: kindOf(edit.path), sha256: edit.path === lockPath ? null : hashText(edit.after) })),
    ...remove.map(item => ({ path: item.path, action: 'remove' as const, kind: 'recipe' as const, sha256: null })),
  ].sort((a, b) => byPath(a.path, b.path));
  const notes = [
    ...merged.notes,
    ...fixedPlan.create.map(file => `新增藍圖固定檔 ${file.path}`),
    ...fixedPlan.edits.map(edit => `藍圖固定檔 ${edit.path} 更新為新版內容`),
    ...lockNotes,
  ];
  if (projectParsed.value.sync !== undefined && conventions.sync === undefined) notes.push('來源沒有 sync：專案既有的 AI 規則文件、hook 與 core.hooksPath 會保留，但不再由 studio 管理與檢查');
  if (source.recipes.size === 0 && projectRecipes.files.size > 0) notes.push(`來源沒有 .studio/recipes，專案的 ${projectRecipes.files.size} 個範本檔案都會移除`);
  const report: UpgradeReport = {
    from, to, studio: { from: currentBinary === null ? null : binaryVersion(currentBinary), to: toolVersion }, files,
    rules: {
      changed: merged.changed, guidelines: merged.guidelines,
      preserved: { exceptions: conventions.exceptions.map(({ rule, path, approvedBy }) => ({ rule, path, approvedBy })), variables: Object.keys(conventions.variables), ignore: conventions.ignore },
      addedVariables: merged.addedVariables,
    },
    sync: sync?.targets ?? [], ignored: source.ignored, notes, applied: false, check: null, errors: [],
  };
  if (!options.yes) return emit(report);

  // 13. 寫入：單一 applyPlan，失敗全部還原。
  const applied = applyPlan({ root, plan: { create, edits, remove } });
  if (!applied.ok) return emit({ ...report, errors: [{ path: '(寫入)', message: applied.message }] });
  /** 檔案已在磁碟上，之後即使後續步驟拋出例外，也要讓呼叫端能回報已寫入的內容。 */
  markWritten({ ...report, applied: true });
  pruneEmptyDirectories({ root, paths: remove.map(item => item.path) });
  if (sync) {
    const finished = finishSync({ root, plan: sync });
    if (finished.length) return emit({ ...report, applied: true, errors: finished });
  }
  const after = listFiles({ root });
  const result = checkProject({
    conventionsText: readFileSync(join(root, conventionsPath), 'utf8'),
    lockText: readOptional(join(root, lockPath)),
    files: after.files,
    skipped: after.skipped,
    read: createReader({ root }),
    changed: null,
    loadTypeScript: typeScriptLoader({ root }),
    syncTargetInfo: syncTargetInspector({ root }),
  });
  if (!after.git) result.notes.unshift('未使用 git，已走訪資料夾並套用預設排除清單');
  return emit({ ...report, applied: true, check: buildReport({ result, commands: [], mode: 'full', toolVersion }) });
}

/** 執行 studio upgrade：預設只列出變更，--yes 才寫入；讀取或寫入後的步驟拋出例外時仍以報告回報，不讓 --json 輸出為空。 @param input 專案根目錄、參數與輸入輸出。 @returns 結束碼。 */
export function runUpgrade({ root, options, io }: { root: string; options: CliOptions; io: CliIo }): number {
  const emit = (report: UpgradeReport) => {
    io.stdout(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatUpgradeText({ report, color: io.color }));
    return options.checkOnly ? exitCodeOfUpgradeCheck(report) : exitCodeOfUpgrade(report);
  };
  /** 已寫入磁碟的報告；非 null 代表例外發生在寫入之後。 */
  let written: UpgradeReport | null = null;
  try {
    return executeUpgrade({ root, options, io, emit, markWritten: report => { written = report; } });
  } catch (error) {
    if (options.debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    if (written) return emit({ ...(written as UpgradeReport), errors: [{ path: '(檢查)', message: '檔案已寫入，但寫入後的步驟失敗；請執行 studio check 確認' }] });
    return emit(emptyUpgradeReport({ errors: [{ path: '(讀取)', message: '讀取規範、範本或專案檔案失敗' }], toolVersion }));
  }
}

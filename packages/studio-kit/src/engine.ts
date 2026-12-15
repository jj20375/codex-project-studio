/** @file 檢查引擎：解析規範與 lock、串接各規則並套用例外；純函式，檔案清單、讀檔與 TypeScript 載入都由呼叫端注入，Studio 與 CLI 共用。 */
import { posix } from 'node:path';
import { checkBlockComments } from './block-comments';
import { checkBoundaries } from './boundaries';
import { checkDdl } from './ddl';
import { checkDuplicateUi } from './duplicate-ui';
import { globMatcher } from './glob';
import { checkDeploy } from './deploy';
import { checkFileLength } from './file-length';
import { checkFixed, checkLock, recipesDirectory } from './lock';
import { checkNaming, directoriesOf } from './naming';
import { loadAllRecipes } from './recipes';
import { syncFindings, type SyncTargetInfo } from './sync';
import { checkContent, checkHeaders } from './text-rules';
import type { Finding, ReadResult, Skipped, TextOf, TypeScriptApi } from './types';
import { parseConventions, parseLock, type ConfigError, type Conventions, type Lock, type RuleId } from './validation';
import { checkVueDuplicateUi } from './vue-duplicate-ui';

/** 輸出時的規則順序，與設計文件的執行順序一致，讓同一次執行輸出穩定。 */
export const ruleOrder: readonly RuleId[] = ['lock', 'sync', 'required', 'naming', 'headers', 'content', 'boundaries', 'fixed', 'tsx-duplicate-ui', 'vue-duplicate-ui', 'block-comments', 'ddl', 'file-length', 'deploy'];
/** 只在規範的 adapters 有設定時才執行的選配規則。 */
export const adapterRules = ['tsx-duplicate-ui', 'vue-duplicate-ui', 'block-comments', 'ddl', 'file-length', 'deploy'] as const satisfies readonly RuleId[];
/** 工具自己的資料夾，不受檔案層級規則檢查。 */
const studioDirectory = '.studio/';

/** 引擎輸入。 */
export interface CheckInput {
  /** .studio/conventions.json 原文；解析與雜湊都用它。 */ conventionsText: string;
  /** .studio/lock.json 原文；不存在時為 null。 */ lockText: string | null;
  /** 專案內全部檔案的 POSIX 相對路徑，已排除 .gitignore 或預設排除清單。 */ files: readonly string[];
  /** 列檔階段已判定無法檢查的檔案（符號連結、過大）。 */ skipped?: readonly Skipped[];
  /** 讀取檔案文字；不能檢查時回傳略過原因。 */ read: (path: string) => ReadResult;
  /** --changed 模式的變動檔案；完整檢查為 null。 */ changed: readonly string[] | null;
  /** 載入使用者專案的 TypeScript，參數為依序嘗試的專案相對資料夾；找不到回傳 null。 */ loadTypeScript?: (directories: string[]) => TypeScriptApi | null;
  /** sync 目標的檔案系統事實（是否為符號連結、CLAUDE.md 是否連到 AGENTS.md）；未提供時視為一般檔案。讀檔會跟隨符號連結，沒有它就無法分辨。 */ syncTargetInfo?: (path: string) => SyncTargetInfo;
}

/** 引擎輸出；CLI 再加上外部指令結果組成報告。 */
export interface EngineResult {
  /** 驗證後的規範；設定錯誤時為 null。 */ conventions: Conventions | null;
  /** 規範或 lock 的設定錯誤。 */ configErrors: ConfigError[];
  /** 依規則順序、路徑、行數排序的問題，含已核准的例外。 */ findings: Finding[];
  /** 無法檢查的檔案。 */ skipped: Skipped[];
  /** 沒有對應任何問題的例外；--changed 模式一律為空。 */ staleExceptions: Array<{ rule: RuleId; path: string }>;
  /** 需要讓使用者知道的說明，例如略過了哪項檢查。 */ notes: string[];
  /** 因缺少條件而沒有執行的規則（例如找不到 typescript 套件）；畫面據此顯示「未執行」，不能當成通過。 */ skippedRules: RuleId[];
  /** 規範沒有設定、本來就不適用的選配規則；畫面不列出，避免顯示成「通過」。 */ inactiveRules: RuleId[];
  /** 統計數字；warnings 為只提醒、不影響結束碼的問題數（例如單檔超過行數上限），不計入 failed。 */ summary: { files: number; failed: number; excepted: number; warnings: number; skipped: number; unsupportedImports: number };
}

/** 檢查必要檔案與資料夾；資料夾須為至少一個檔案的上層。符號連結與過大檔案雖不檢查內容，仍算存在，呼叫端須把它們一併放入 files。 @param input 必要項目與全部（含略過）檔案。 @returns 必要項目問題。 */
export function checkRequired({ required, files }: { required: Conventions['required']; files: ReadonlySet<string> }): Finding[] {
  const directories = new Set(directoriesOf([...files]));
  return [
    ...required.files.filter(path => !files.has(path)).map((path): Finding => ({ rule: 'required', path, message: '缺少規範要求的檔案' })),
    ...required.directories
      .filter(path => !directories.has(path.replace(/\/+$/, '')))
      .map((path): Finding => ({ rule: 'required', path, message: '缺少規範要求的資料夾（資料夾內至少要有一個檔案）' })),
  ];
}

/** 比較兩筆問題的輸出順序。 */
function compareFindings(left: Finding, right: Finding) {
  return ruleOrder.indexOf(left.rule) - ruleOrder.indexOf(right.rule)
    || (left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
    || (left.line ?? 0) - (right.line ?? 0)
    || (left.message < right.message ? -1 : left.message > right.message ? 1 : 0);
}

/** 設定錯誤時的空結果。 @param configErrors 設定錯誤。 @returns 不含檢查結果的輸出。 */
function failed(configErrors: ConfigError[]): EngineResult {
  return { conventions: null, configErrors, findings: [], skipped: [], staleExceptions: [], notes: [], skippedRules: [], inactiveRules: [], summary: { files: 0, failed: 0, excepted: 0, warnings: 0, skipped: 0, unsupportedImports: 0 } };
}

/** 依規範檢查專案。 @param input 規範、lock、檔案清單與注入的讀檔函式。 @returns 檢查結果。 */
export function checkProject(input: CheckInput): EngineResult {
  const parsed = parseConventions(input.conventionsText);
  if (!parsed.value) return failed(parsed.errors);
  const conventions = parsed.value;
  let lock: Lock | null = null;
  if (input.lockText !== null) {
    const parsedLock = parseLock(input.lockText);
    if (!parsedLock.value) return failed(parsedLock.errors);
    lock = parsedLock.value;
  }

  const ignored = globMatcher(conventions.ignore);
  const files = input.files.filter(path => !ignored(path)).sort();
  const allFiles = new Set(files);
  /** 略過清單以路徑去重，列檔與讀檔階段都會加入。 */
  const skipped = new Map<string, string>();
  for (const entry of input.skipped ?? []) if (!ignored(entry.path) && !entry.path.startsWith(studioDirectory)) skipped.set(entry.path, entry.reason);
  /** 每個檔案只讀一次，多條規則共用。 */
  const cache = new Map<string, string | undefined>();
  const text: TextOf = path => {
    if (cache.has(path)) return cache.get(path);
    const result = input.read(path);
    const value = 'text' in result ? result.text : undefined;
    if ('skip' in result) skipped.set(path, result.skip);
    cache.set(path, value);
    return value;
  };
  const changed = input.changed ? new Set(input.changed) : null;
  const checked = files.filter(path => !path.startsWith(studioDirectory) && (!changed || changed.has(path)));
  const notes: string[] = [];
  const skippedRules: RuleId[] = [];
  /** 範本檔交給 lock 比對；範本不可被 ignore 排除（與 studio lock 的認定一致），讀不到的範本不放入，會被視為與 lock 不符。 */
  const recipes = new Map<string, string>();
  for (const path of input.files) {
    if (!path.startsWith(recipesDirectory)) continue;
    const source = text(path);
    if (source !== undefined) recipes.set(path, source);
  }
  /** sync 目標直接讀取，不依賴列檔清單（可能被 .gitignore 排除）；讀不到視為不存在，且不加入略過清單，避免把尚未產生的 AGENTS.md 等記成「無法讀取」。 */
  const readSyncTarget = (path: string) => {
    const result = input.read(path);
    return 'text' in result ? result.text : null;
  };
  const loadedRecipes = conventions.sync ? loadAllRecipes({ files: recipes, conventions }).recipes.map(item => item.recipe) : [];

  const boundaries = checkBoundaries({ conventions, files: checked, allFiles, text });
  const findings: Finding[] = [
    ...checkLock({ conventionsText: input.conventionsText, lock, recipes }),
    ...syncFindings({ conventions, recipes: loadedRecipes, readText: readSyncTarget, targetInfo: input.syncTargetInfo }),
    ...checkRequired({ required: conventions.required, files: new Set([...allFiles, ...skipped.keys()]) }),
    ...checkNaming({ rules: conventions.naming, files: checked }),
    ...checkHeaders({ rules: conventions.headers, files: checked, text }),
    ...checkContent({ rules: conventions.content, files: checked, text }),
    ...boundaries.findings,
    ...checkFixed({ fixed: conventions.fixed, lock, files: allFiles, skipped, text }),
  ];

  /** 重複 UI 檢查是否真的執行；沒執行時，該規則的例外不能判定為過期。 */
  let duplicateUiRan = false;
  const adapter = conventions.adapters['tsx-duplicate-ui'];
  if (adapter) {
    const matches = globMatcher(adapter.include);
    const sources = files.filter(path => !path.startsWith(studioDirectory) && /\.[jt]sx$/.test(path) && matches(path));
    if (sources.length) {
      const typescript = input.loadTypeScript?.(['.', posix.dirname(sources[0])]) ?? null;
      if (typescript) {
        duplicateUiRan = true;
        findings.push(...checkDuplicateUi({ adapter, files: sources, text, typescript, changed }));
      }
      else {
        notes.push('找不到專案的 typescript 套件，已略過重複 UI 檢查（tsx-duplicate-ui）；安裝前端依賴後即可檢查');
        skippedRules.push('tsx-duplicate-ui');
      }
    }
  }
  const vueAdapter = conventions.adapters['vue-duplicate-ui'];
  if (vueAdapter) findings.push(...checkVueDuplicateUi({ adapter: vueAdapter, files: files.filter(path => !path.startsWith(studioDirectory)), text, changed }));
  const { 'block-comments': blockComments, ddl, 'file-length': fileLength, deploy } = conventions.adapters;
  if (deploy) findings.push(...checkDeploy({ adapter: deploy, files: [...allFiles].filter(path => !path.startsWith(studioDirectory)), checked, text }));
  if (blockComments) findings.push(...checkBlockComments({ adapter: blockComments, files: checked, text }));
  if (ddl) findings.push(...checkDdl({ adapter: ddl, files: checked, text }));
  if (fileLength) findings.push(...checkFileLength({ adapter: fileLength, files: checked, text }));

  const used = new Set<number>();
  const resolved = findings.map(finding => {
    const index = conventions.exceptions.findIndex(entry => entry.rule === finding.rule && entry.path === finding.path);
    if (index < 0) return finding;
    used.add(index);
    const { reason, approvedBy } = conventions.exceptions[index];
    return { ...finding, exception: { reason, approvedBy } };
  }).sort(compareFindings);
  /** 規範沒有設定的選配規則。 */
  const inactive = new Set<RuleId>(adapterRules.filter(rule => !conventions.adapters[rule]));
  /** 檢查沒有真的執行的例外（檔案被略過、重複 UI 檢查未執行、選配規則未設定）不判定為過期，避免誤導使用者刪除有效的核准例外。 */
  const staleExceptions = changed ? [] : conventions.exceptions
    .filter((entry, index) => !used.has(index) && !skipped.has(entry.path) && (entry.rule !== 'tsx-duplicate-ui' || duplicateUiRan) && !inactive.has(entry.rule))
    .map(({ rule, path }) => ({ rule, path }));
  const excepted = resolved.filter(finding => finding.exception).length;
  const warnings = resolved.filter(finding => !finding.exception && finding.severity === 'warning').length;

  return {
    conventions,
    configErrors: [],
    findings: resolved,
    skipped: [...skipped].map(([path, reason]) => ({ path, reason })).sort((left, right) => (left.path < right.path ? -1 : 1)),
    staleExceptions,
    notes,
    skippedRules,
    inactiveRules: [...inactive],
    summary: { files: checked.length, failed: resolved.length - excepted - warnings, excepted, warnings, skipped: skipped.size, unsupportedImports: boundaries.unsupported },
  };
}

/** @file studio upgrade 的純邏輯：版本比較、規範合併（規則欄位取來源、專案自有欄位保留）、語意比較、範本差異、lock 計算、studio.mjs banner 解析，以及交給 applyPlan 的路徑驗證（只允許 .studio/ 底下的專案相對路徑）；不讀寫檔案。 */
import { createLock } from './lock';
import type { ConfigError, Lock } from './validation';

/** 專案中 studio 工具的位置。 */
export const studioBinaryPath = '.studio/studio.mjs';
/** 升級時以來源取代的規範欄位，順序也是報告 rules.changed 的順序。 */
export const replacedFields = ['schemaVersion', 'name', 'version', 'description', 'layers', 'boundaries', 'required', 'naming', 'headers', 'content', 'fixed', 'commands', 'adapters', 'sync'] as const;
/** 來源沒有時附加在最後的欄位與順序。 */
const appendedFields = ['guidelines', 'ignore', 'exceptions', 'variables'] as const;
/** 打包 banner：第一行 shebang，第二行「// studio <版本>：」。 */
const bannerPattern = /^#!\/usr\/bin\/env node\r?\n\/\/ studio (\S+?)：/;
/** 路徑每一段允許的字元。 */
const segmentPattern = /^[A-Za-z0-9._-]+$/;
/** 路徑長度上限（與來源讀取一致）。 */
export const maxUpgradePathLength = 240;
/** 升級唯一允許寫入的上層資料夾。 */
const studioDirectory = '.studio';

/** 判斷值是否為一般 JSON 物件。 @param value 任意值。 @returns 是否為非 null、非陣列的物件。 */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 比較 X.Y.Z 版本（呼叫端須先驗證格式）。 @returns 負數、0、正數。 */
export function compareVersions(left: string, right: string): number {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  return 0;
}

/** 鍵排序後的 JSON，用來判斷語意是否相同（不受排版與鍵順序影響）；undefined 輸出為 'undefined'。 */
export function canonicalJson(value: unknown): string {
  const sort = (item: unknown): unknown => Array.isArray(item) ? item.map(sort)
    : isJsonObject(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, sort(item[key])])) : item;
  return JSON.stringify(sort(value)) ?? 'undefined';
}

/** 規範合併結果。 */
export interface MergedConventions {
  /** 合併後的 JSON 物件。 */ value: Record<string, unknown>;
  /** 2 空白縮排加結尾換行的文字。 */ text: string;
  /** 內容改變的欄位：replacedFields 依序，最後是 guidelines。 */ changed: string[];
  /** 開發準則取自來源或保留專案。 */ guidelines: 'source' | 'project';
  /** 由來源補上的變數鍵，依字母排序。 */ addedVariables: string[];
  /** 給使用者的補充說明。 */ notes: string[];
}

/** 合併規範：鍵順序依來源；exceptions、ignore 保留專案；variables 保留專案的值並補上來源新增的鍵；guidelines 來源非空才取來源。以 JSON 原文合併，不寫入 zod 預設值。 @param input 專案與來源 conventions.json 的 JSON 物件。 @returns 合併結果。 */
export function mergeConventions({ project, source }: { project: Record<string, unknown>; source: Record<string, unknown> }): MergedConventions {
  const fromSource = Array.isArray(source.guidelines) && source.guidelines.length > 0;
  const projectVariables = isJsonObject(project.variables) ? project.variables : {};
  const sourceVariables = isJsonObject(source.variables) ? source.variables : {};
  const addedVariables = Object.keys(sourceVariables).filter(key => !Object.hasOwn(projectVariables, key)).sort();
  /** 欄位的合併值；undefined 代表結果不含此欄位。 */
  const pick = (key: string): unknown => {
    if (key === 'guidelines') return fromSource ? source.guidelines : project.guidelines;
    if (key === 'exceptions' || key === 'ignore') return project[key];
    if (key === 'variables') {
      if (project.variables === undefined && addedVariables.length === 0) return undefined;
      return { ...projectVariables, ...Object.fromEntries(addedVariables.map(name => [name, sourceVariables[name]])) };
    }
    return source[key];
  };
  const value: Record<string, unknown> = {};
  for (const key of [...Object.keys(source), ...appendedFields.filter(key => !Object.hasOwn(source, key))]) {
    const merged = pick(key);
    /** 以 defineProperty 建立自有屬性：直接指派 __proto__ 會改寫原型，讓 changed 與輸出被污染。 */
    if (merged !== undefined) Object.defineProperty(value, key, { value: merged, enumerable: true, writable: true, configurable: true });
  }
  const changed = [...replacedFields, 'guidelines'].filter(key => canonicalJson(project[key]) !== canonicalJson(value[key]));
  const notes: string[] = [];
  if (source.exceptions !== undefined && canonicalJson(source.exceptions) !== canonicalJson(project.exceptions)) notes.push('來源的 exceptions 與專案不同，已保留專案的例外；需要時由負責人調整');
  if (source.ignore !== undefined && canonicalJson(source.ignore) !== canonicalJson(project.ignore)) notes.push('來源的 ignore 與專案不同，已保留專案的設定');
  if (addedVariables.length) notes.push(`由來源補上專案變數 ${addedVariables.join('、')}`);
  return { value, text: `${JSON.stringify(value, null, 2)}\n`, changed, guidelines: fromSource ? 'source' : 'project', addedVariables, notes };
}

/** 依路徑（UTF-16 順序）排序的比較函式，讓輸出與平台語系無關。 */
function byPath(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 範本差異：來源有專案沒有為新增、內容不同為修改、專案有來源沒有為刪除；依路徑排序。 @param input 專案與來源的範本（專案相對路徑 → 文字）。 @returns 新增、修改與刪除清單。 */
export function diffRecipes({ project, source }: { project: ReadonlyMap<string, string>; source: ReadonlyMap<string, string> }): {
  create: Array<{ path: string; text: string }>; edits: Array<{ path: string; before: string; after: string }>; remove: Array<{ path: string; before: string }>;
} {
  const create: Array<{ path: string; text: string }> = [];
  const edits: Array<{ path: string; before: string; after: string }> = [];
  const remove: Array<{ path: string; before: string }> = [];
  for (const [path, text] of source) {
    const before = project.get(path);
    if (before === undefined) create.push({ path, text });
    else if (before !== text) edits.push({ path, before, after: text });
  }
  for (const [path, before] of project) if (!source.has(path)) remove.push({ path, before });
  return { create: create.sort((a, b) => byPath(a.path, b.path)), edits: edits.sort((a, b) => byPath(a.path, b.path)), remove: remove.sort((a, b) => byPath(a.path, b.path)) };
}

/**
 * 計算升級後的 lock：規範與範本依新內容雜湊；由來源寫入（新增或更新）的固定檔依寫入內容鎖定；其餘仍為固定檔的路徑沿用舊 lock 的雜湊（不替先前被竄改的固定檔核准），新加入的固定檔以 readFixed 取得的專案目前內容鎖定。
 * @param input 新規範原文、新範本（專案相對路徑 → 文字）、新規範的 fixed、舊 lock、由來源寫入的固定檔（路徑 → 寫入後內容）、讀取新固定檔的函式（不存在或無法核對回傳 null）、工具版本與時間。
 * @returns lock、以目前內容鎖定的新固定檔、未能鎖定的新固定檔（皆排序）。
 */
export function upgradeLock({ conventionsText, recipeTexts, fixed, previous, written = {}, readFixed, tool, now }: {
  conventionsText: string; recipeTexts: Readonly<Record<string, string>>; fixed: readonly string[]; previous: Lock;
  written?: Readonly<Record<string, string>>; readFixed: (path: string) => string | null; tool: string; now: Date;
}): { lock: Lock; newlyLocked: string[]; missing: string[] } {
  /** 以項目清單再轉成物件，避免路徑為 __proto__ 時直接指派改寫原型。 */
  const fixedEntries: Array<[string, string]> = [];
  const newlyLocked: string[] = [];
  const missing: string[] = [];
  for (const path of fixed) {
    if (Object.hasOwn(written, path)) { fixedEntries.push([path, written[path]]); continue; }
    if (Object.hasOwn(previous.fixed, path)) continue;
    const text = readFixed(path);
    if (text === null) missing.push(path);
    else { fixedEntries.push([path, text]); newlyLocked.push(path); }
  }
  const fixedTexts: Record<string, string> = Object.fromEntries(fixedEntries);
  const lock = createLock({ conventionsText, fixedTexts, recipeTexts, tool, now });
  const kept = fixed.filter(path => !Object.hasOwn(written, path) && Object.hasOwn(previous.fixed, path)).map(path => [path, previous.fixed[path]] as const);
  lock.fixed = Object.fromEntries([...Object.entries(lock.fixed), ...kept].sort(([a], [b]) => byPath(a, b)));
  return { lock, newlyLocked: newlyLocked.sort(), missing: missing.sort() };
}

/** 兩份 lock 除 lockedAt 外是否相同；相同時升級不改寫 lock，維持冪等。 @param input 兩份 lock。 @returns 是否相同。 */
export function sameLock(left: Lock, right: Lock): boolean {
  const strip = ({ lockedAt: _lockedAt, ...rest }: Lock) => rest;
  return canonicalJson(strip(left)) === canonicalJson(strip(right));
}

/** 從 studio.mjs 的打包 banner 取出版本；不是打包後的檔案回傳 null。 @param text studio.mjs 文字。 @returns 版本或 null。 */
export function binaryVersion(text: string): string | null {
  return bannerPattern.exec(text)?.[1] ?? null;
}

/** 單一路徑段落是否可安全用在升級：只含英數字與 . _ -、不是 . 或 ..（也不是全點）、不以點結尾（Windows 會省略）、不以 .git 開頭（不分大小寫；.gitignore 等會讓 git 的檔案列舉與升級鎖定不一致）。 @param segment 路徑的一段。 @returns 是否安全。 */
export function isUpgradeSegment(segment: string): boolean {
  return segmentPattern.test(segment) && !/^\.+$/.test(segment) && !segment.endsWith('.') && !segment.toLowerCase().startsWith('.git');
}

/** 判斷路徑能否交給 applyPlan 寫入：專案相對 POSIX 路徑、至少兩段且第一段正好是 .studio（大小寫必須相同，避免在不分大小寫的檔案系統上對應到別的目錄）、每段都通過 isUpgradeSegment（因此沒有 ..、空段落、反斜線、控制字元與 .git）、長度不超過上限。升級只會動 .studio/ 底下的檔案，其餘（含 AGENTS.md 等 sync 目標）由 sync 的流程負責。 @param path 專案相對路徑。 @returns 是否可寫入。 */
export function isUpgradePath(path: string): boolean {
  const segments = path.split('/');
  return path.length <= maxUpgradePathLength && segments.length >= 2 && segments[0] === studioDirectory && segments.every(isUpgradeSegment);
}

/** 驗證升級將寫入的所有路徑（新增、修改、刪除合併後傳入）：每條都要通過 isUpgradePath，且不可有只差大小寫的重複（不分大小寫的檔案系統上會互相覆蓋）。 @param input 專案相對路徑清單。 @returns 不合法路徑的錯誤，空陣列代表全部安全；訊息只含相對路徑。 */
export function upgradePathErrors({ paths }: { paths: readonly string[] }): ConfigError[] {
  const errors: ConfigError[] = [];
  const seen = new Set<string>();
  for (const path of paths) {
    if (!isUpgradePath(path)) {
      errors.push({ path, message: '升級只能寫入 .studio/ 底下、檔名只含英數字與 . _ - 的專案相對路徑' });
      continue;
    }
    const key = path.toLowerCase();
    if (seen.has(key)) errors.push({ path, message: '此路徑與其他檔案只差大小寫，不分大小寫的檔案系統上會互相覆蓋' });
    seen.add(key);
  }
  return errors;
}

/** 回報在不分大小寫下與先前項目重複的項目（保留先出現者）；不分大小寫的檔案系統上兩者是同一個檔案。 @param input 名稱或路徑清單。 @returns 後出現的重複項目，維持輸入順序。 */
export function caseDuplicates({ paths }: { paths: readonly string[] }): string[] {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const path of paths) {
    const key = path.toLowerCase();
    if (seen.has(key)) duplicates.push(path);
    seen.add(key);
  }
  return duplicates;
}

/** 找出 JSON 內任何層級的自有 __proto__ 鍵（JSON.parse 會把它建成一般屬性，合併或之後的指派可能改寫原型）；有就拒絕。 @param input 已解析的 JSON 值與訊息名稱（「來源」或「專案」）。 @returns 每個 __proto__ 鍵一筆錯誤；訊息只含 JSON 路徑。 */
export function unsafeKeyErrors({ value, label }: { value: unknown; label: string }): ConfigError[] {
  const errors: ConfigError[] = [];
  const walk = (item: unknown, path: string) => {
    if (Array.isArray(item)) item.forEach((child, index) => walk(child, `${path}[${index}]`));
    else if (isJsonObject(item)) {
      for (const key of Object.keys(item)) {
        const child = path === '' ? key : `${path}.${key}`;
        if (key === '__proto__') errors.push({ path: `${label} conventions.json:${child}`, message: `${label}的規範含有不允許的 __proto__ 欄位` });
        walk(item[key], child);
      }
    }
  };
  walk(value, '');
  return errors;
}

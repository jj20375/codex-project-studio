/** @file 讀取 studio upgrade 的來源 .studio、來源規範宣告的固定檔與專案的 .studio/recipes：逐層 lstat、不跟隨符號連結，限制檔名字元、路徑長度、深度、檔案數與大小；只讀取，錯誤訊息只含相對路徑。 */
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { claudeSettingsPath } from './claude-settings';
import { maxFileBytes } from './files';
import { conventionsPath, recipesDirectory } from './lock';
import type { Skipped } from './types';
import { caseDuplicates, isUpgradeSegment, maxUpgradePathLength } from './upgrade';
import type { ConfigError } from './validation';

/** recipes 底下的資料夾深度上限。 */
const maxDepth = 8;
/** 範本檔案數上限。 */
export const maxRecipeFiles = 512;
/** 範本檔案合計大小上限（位元組）。 */
export const maxRecipeBytes = 4 * 1024 * 1024;
/** 一棵範本樹最多回報的錯誤數；超出的以一行摘要代替，避免惡意或龐大的資料夾產生巨量錯誤。 */
export const maxTreeErrors = 20;
/** 檔名只含安全字元（與 isUpgradeSegment 的字元規則相同），這類名稱可以在錯誤中顯示。 */
const displayableName = /^[A-Za-z0-9._-]+$/;
/** 來源 .studio 內不使用的項目與原因。 */
const ignoredReasons: Readonly<Record<string, string>> = { 'lock.json': '升級後依新規範重新產生', 'studio.mjs': '改用執行中的 studio.mjs', hooks: '由升級後的 sync 重新產生' };
/** 專案中 .studio 資料夾的相對路徑。 */
const studioDirectory = '.studio';
/** 固定檔合計大小上限（位元組）。 */
export const maxFixedBytes = 4 * 1024 * 1024;
/** 不可當作固定檔由來源帶入的路徑：sync 管理的 AI 規則文件與 Claude Code 設定由 sync 產生。 */
const syncManagedFiles: readonly string[] = ['AGENTS.md', 'CLAUDE.md', claudeSettingsPath];
/** 找不到來源規範時的訊息。 */
const noConventions = '來源資料夾沒有 .studio/conventions.json';

/** 子樹讀取結果；errors 非空代表整體拒絕。 */
export interface TreeResult {
  /** 專案相對路徑 → 文字，依路徑排序。 */ files: Map<string, string>;
  /** 拒絕原因。 */ errors: ConfigError[];
}

/** 依路徑（UTF-16 順序）排序的比較函式。 */
function byPath(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 讀取一個一般檔案：不是連結、不超過 1 MiB、不含 NUL；給定 budget 時，檔案大於剩餘額度就在讀取前回傳 over。 @param input 根目錄、相對路徑、訊息名稱（「來源」或「專案」）與剩餘位元組額度（選填）。 @returns 文字、超出額度或錯誤。 */
function readPlain({ base, path, label, budget }: { base: string; path: string; label: string; budget?: number }): { text: string } | { over: true } | ConfigError {
  let info;
  try { info = lstatSync(join(base, path)); } catch { return { path, message: `${label}的此檔案無法讀取` }; }
  if (info.isSymbolicLink()) return { path, message: `${label}的此項目是符號連結；升級不跟隨符號連結` };
  if (!info.isFile()) return { path, message: `${label}的此項目不是一般檔案` };
  if (info.size > maxFileBytes) return { path, message: `${label}的此檔案超過 1 MiB` };
  if (budget !== undefined && info.size > budget) return { over: true };
  let buffer;
  try { buffer = readFileSync(join(base, path)); } catch { return { path, message: `${label}的此檔案無法讀取` }; }
  if (buffer.includes(0)) return { path, message: `${label}的此檔案含有二進位內容` };
  // 不是合法 UTF-8 的檔案不能悄悄換成 U+FFFD：寫進專案的內容會與來源不同，鎖定與檢查讀到的也不一致；保留 BOM，與原本相同
  try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer) }; }
  catch { return { path, message: `${label}的此檔案不是有效的 UTF-8 文字` }; }
}

/** 讀取 base 底下的 .studio/recipes/**，不跟隨符號連結；資料夾不存在時回傳空清單。檔名須通過 isUpgradeSegment（拒絕 .git 開頭如 .gitignore、結尾點等），同層不可有只差大小寫的重複。檔案數與合計大小在讀取每個檔案前先以 lstat 的大小檢查，超過上限就立即停止，不會把整棵樹讀進記憶體；錯誤最多回報 maxTreeErrors 筆。 @param input 根目錄（來源資料夾或專案根目錄）與訊息名稱。 @returns 檔案與錯誤。 */
export function readRecipeTree({ base, label }: { base: string; label: string }): TreeResult {
  const files = new Map<string, string>();
  const errors: ConfigError[] = [];
  const top = recipesDirectory.slice(0, -1);
  let info;
  try { info = lstatSync(join(base, top)); } catch { return { files, errors }; }
  if (info.isSymbolicLink() || !info.isDirectory()) return { files, errors: [{ path: top, message: `${label}的此項目是符號連結或不是資料夾` }] };
  let total = 0;
  /** 已達上限（檔案數、總大小或錯誤數）後不再讀取與往下走。 */
  let stopped = false;
  /** 是否有錯誤因超過 maxTreeErrors 而未列出。 */
  let omitted = false;
  const report = (error: ConfigError) => {
    if (errors.length < maxTreeErrors) errors.push(error);
    else { omitted = true; stopped = true; }
  };
  const visit = (directory: string, depth: number) => {
    if (depth > maxDepth) { report({ path: directory, message: `${label}的範本資料夾超過 ${maxDepth} 層` }); return; }
    let entries;
    try { entries = readdirSync(join(base, directory), { withFileTypes: true }); } catch { report({ path: directory, message: `${label}的此資料夾無法讀取` }); return; }
    entries.sort((a, b) => byPath(a.name, b.name));
    const duplicated = new Set(caseDuplicates({ paths: entries.map(entry => entry.name) }));
    for (const entry of entries) {
      if (stopped) return;
      const path = `${directory}/${entry.name}`;
      if (displayableName.test(entry.name) && entry.name.toLowerCase().startsWith('.git') && path.length <= maxUpgradePathLength) {
        report({ path, message: `${label}的範本不可使用 .git 開頭的檔名（.gitignore 等會讓檢查與鎖定不一致）` });
        continue;
      }
      if (!isUpgradeSegment(entry.name) || path.length > maxUpgradePathLength) {
        report({ path: `${directory}/(名稱不合法)`, message: `${label}的檔名只能使用英數字與 . _ -，路徑不超過 ${maxUpgradePathLength} 字` });
        continue;
      }
      if (duplicated.has(entry.name)) {
        report({ path, message: `${label}有只差大小寫的重複項目，不分大小寫的檔案系統上會互相覆蓋` });
        continue;
      }
      if (entry.isSymbolicLink()) report({ path, message: `${label}的此項目是符號連結；升級不跟隨符號連結` });
      else if (entry.isDirectory()) visit(path, depth + 1);
      else if (!entry.isFile()) report({ path, message: `${label}的此項目不是一般檔案` });
      else if (files.size >= maxRecipeFiles) {
        report({ path: top, message: `${label}的範本檔案超過 ${maxRecipeFiles} 個` });
        stopped = true;
      } else {
        const result = readPlain({ base, path, label, budget: maxRecipeBytes - total });
        if ('over' in result) {
          report({ path: top, message: `${label}的範本檔案合計超過 4 MiB` });
          stopped = true;
        } else if ('message' in result) report(result);
        else { total += Buffer.byteLength(result.text); files.set(path, result.text); }
      }
    }
  };
  visit(top, 1);
  if (omitted) errors.push({ path: top, message: `${label}還有其他問題未列出，請先修正以上項目` });
  return { files: new Map([...files].sort(([a], [b]) => byPath(a, b))), errors };
}

/** 升級來源。 */
export interface UpgradeSource {
  /** 來源 conventions.json 原文。 */ conventionsText: string;
  /** 來源範本（專案相對路徑 → 文字）。 */ recipes: Map<string, string>;
  /** 來源提供內容的固定檔（專案相對路徑 → 文字），只含來源規範 fixed 宣告、且來源資料夾內確實存在的檔案。 */ fixed: Map<string, string>;
  /** 來源 .studio 內未使用的項目。 */ ignored: Skipped[];
}

/** 逐位元組的 sha256（不做換行正規化）：來源被改成不同換行也要偵測得到。 @param text 文字。 @returns 十六進位。 */
function exactHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 來源內容的雜湊：規範原文在前，其後是全部範本與固定檔，依路徑排序，每筆為「路徑、NUL、內容的 sha256、換行」。呼叫端（runner）以同樣的方法計算期望值，傳給 --expect-source；studio 對已讀進記憶體的內容計算，所以比對通過就代表之後寫入的正是呼叫端確認過的來源。沒有固定檔時與舊版算法相同。 @param source 來源規範、範本與固定檔。 @returns 十六進位。 */
export function sourceDigest({ conventionsText, recipes, fixed = new Map() }: { conventionsText: string; recipes: ReadonlyMap<string, string>; fixed?: ReadonlyMap<string, string> }): string {
  const entries = [[conventionsPath, conventionsText] as const, ...[...recipes, ...fixed].sort(([a], [b]) => byPath(a, b))];
  return exactHash(entries.map(([path, text]) => `${path}\0${exactHash(text)}\n`).join(''));
}

/** 來源規範 fixed 宣告中可以由來源帶入內容的路徑：每段通過 isUpgradeSegment、長度在上限內、不在 .studio/ 底下（lock、studio.mjs、hooks 由升級自己產生），也不是 sync 管理的檔案（皆不分大小寫）。 @param path 宣告的路徑。 @returns 是否可帶入。 */
export function isFixedSourcePath(path: string): boolean {
  // 以小寫比對：不分大小寫的檔案系統上 .Studio/lock.json 就是 .studio/lock.json
  const lower = path.toLowerCase();
  return path.length <= maxUpgradePathLength && path.split('/').every(isUpgradeSegment)
    && !lower.startsWith(`${studioDirectory}/`) && !syncManagedFiles.some(item => item.toLowerCase() === lower);
}

/** 從來源規範原文取出 fixed 宣告；不是合法 JSON 或格式不對時回傳空陣列，交給之後的規範驗證回報。 @param text 來源 conventions.json 原文。 @returns 字串路徑清單。 */
function declaredFixed(text: string): string[] {
  try {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    const fixed = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as { fixed?: unknown }).fixed : undefined;
    return Array.isArray(fixed) ? fixed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

/** 讀取來源提供的固定檔：只讀 fixed 宣告且通過 isFixedSourcePath 的路徑；每一層上層資料夾都不可是符號連結，不存在的檔案略過（代表來源不提供，維持以專案內容鎖定的舊行為）。合計大小不超過 maxFixedBytes。 @param input 來源資料夾與宣告的路徑。 @returns 固定檔與錯誤。 */
function readFixedFiles({ base, paths }: { base: string; paths: readonly string[] }): TreeResult {
  const files = new Map<string, string>();
  const errors: ConfigError[] = [];
  let total = 0;
  for (const path of [...new Set(paths)].filter(isFixedSourcePath).sort(byPath)) {
    let current = base;
    let usable = true;
    for (const segment of path.split('/').slice(0, -1)) {
      current = join(current, segment);
      let info;
      try { info = lstatSync(current); } catch { usable = false; break; }
      if (info.isSymbolicLink() || !info.isDirectory()) { errors.push({ path, message: '來源固定檔的上層資料夾是符號連結或不是資料夾' }); usable = false; break; }
    }
    if (!usable) continue;
    try { lstatSync(join(base, path)); } catch { continue; }
    const result = readPlain({ base, path, label: '來源', budget: maxFixedBytes - total });
    if ('over' in result) { errors.push({ path, message: '來源固定檔合計超過 4 MiB' }); break; }
    if ('message' in result) errors.push(result);
    else { total += Buffer.byteLength(result.text); files.set(path, result.text); }
  }
  return { files, errors };
}

/** 讀取升級來源：from 本身可以是使用者指定的連結（以 stat 判斷為資料夾），其下的 .studio、conventions.json、recipes 與固定檔一律不跟隨連結；.studio 以外只讀取來源規範 fixed 宣告的檔案。 @param input 已解析的來源資料夾絕對路徑。 @returns 來源或錯誤。 */
export function readUpgradeSource({ from }: { from: string }): { value: UpgradeSource | null; errors: ConfigError[] } {
  const fail = (errors: ConfigError[]) => ({ value: null, errors });
  try {
    if (!statSync(from).isDirectory()) return fail([{ path: '(來源)', message: '找不到來源資料夾' }]);
  } catch {
    return fail([{ path: '(來源)', message: '找不到來源資料夾' }]);
  }
  let info;
  try { info = lstatSync(join(from, studioDirectory)); } catch { return fail([{ path: '(來源)', message: noConventions }]); }
  if (info.isSymbolicLink() || !info.isDirectory()) return fail([{ path: studioDirectory, message: '來源的此項目是符號連結或不是資料夾' }]);
  const errors: ConfigError[] = [];
  const conventions = readPlain({ base: from, path: conventionsPath, label: '來源' });
  let conventionsText = '';
  if ('message' in conventions) {
    let missing = false;
    try { lstatSync(join(from, conventionsPath)); } catch { missing = true; }
    errors.push(missing ? { path: '(來源)', message: noConventions } : conventions);
  } else if ('text' in conventions) conventionsText = conventions.text;
  const ignored: Skipped[] = [];
  let names: string[] = [];
  try { names = readdirSync(join(from, studioDirectory)).sort(byPath); } catch { errors.push({ path: studioDirectory, message: '來源的此資料夾無法讀取' }); }
  for (const name of names) {
    if (name === 'conventions.json' || name === 'recipes') continue;
    const path = isUpgradeSegment(name) ? `${studioDirectory}/${name}` : `${studioDirectory}/(名稱不合法)`;
    ignored.push({ path, reason: Object.hasOwn(ignoredReasons, name) ? ignoredReasons[name] : '不屬於升級範圍' });
  }
  const tree = readRecipeTree({ base: from, label: '來源' });
  errors.push(...tree.errors);
  const fixed = readFixedFiles({ base: from, paths: declaredFixed(conventionsText) });
  errors.push(...fixed.errors);
  if (errors.length) return fail(errors);
  /** 名稱不合法者以固定文字呈現，排序後保持穩定。 */
  ignored.sort((a, b) => byPath(a.path, b.path));
  return { value: { conventionsText, recipes: tree.files, fixed: fixed.files, ignored }, errors };
}

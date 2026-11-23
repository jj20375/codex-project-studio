/** @file 讀取 studio upgrade 的來源 .studio 與專案的 .studio/recipes：逐層 lstat、不跟隨符號連結，限制檔名字元、路徑長度、深度、檔案數與大小；只讀取，錯誤訊息只含相對路徑。 */
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { maxFileBytes } from './files';
import { conventionsPath, recipesDirectory } from './lock';
import type { Skipped } from './types';
import { isUpgradeSegment, maxUpgradePathLength } from './upgrade';
import type { ConfigError } from './validation';

/** recipes 底下的資料夾深度上限。 */
const maxDepth = 8;
/** 範本檔案數上限。 */
export const maxRecipeFiles = 512;
/** 範本檔案合計大小上限（位元組）。 */
export const maxRecipeBytes = 4 * 1024 * 1024;
/** 來源 .studio 內不使用的項目與原因。 */
const ignoredReasons: Readonly<Record<string, string>> = { 'lock.json': '升級後依新規範重新產生', 'studio.mjs': '改用執行中的 studio.mjs', hooks: '由升級後的 sync 重新產生' };
/** 專案中 .studio 資料夾的相對路徑。 */
const studioDirectory = '.studio';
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

/** 讀取一個一般檔案：不是連結、不超過 1 MiB、不含 NUL。 @param input 根目錄、相對路徑與訊息名稱（「來源」或「專案」）。 @returns 文字或錯誤。 */
function readPlain({ base, path, label }: { base: string; path: string; label: string }): { text: string } | ConfigError {
  let info;
  try { info = lstatSync(join(base, path)); } catch { return { path, message: `${label}的此檔案無法讀取` }; }
  if (info.isSymbolicLink()) return { path, message: `${label}的此項目是符號連結；升級不跟隨符號連結` };
  if (!info.isFile()) return { path, message: `${label}的此項目不是一般檔案` };
  if (info.size > maxFileBytes) return { path, message: `${label}的此檔案超過 1 MiB` };
  let buffer;
  try { buffer = readFileSync(join(base, path)); } catch { return { path, message: `${label}的此檔案無法讀取` }; }
  if (buffer.includes(0)) return { path, message: `${label}的此檔案含有二進位內容` };
  return { text: buffer.toString('utf8') };
}

/** 讀取 base 底下的 .studio/recipes/**，不跟隨符號連結；資料夾不存在時回傳空清單。檔名須通過 isUpgradeSegment（拒絕 .git、結尾點等），且不可有只差大小寫的重複。 @param input 根目錄（來源資料夾或專案根目錄）與訊息名稱。 @returns 檔案與錯誤。 */
export function readRecipeTree({ base, label }: { base: string; label: string }): TreeResult {
  const files = new Map<string, string>();
  const errors: ConfigError[] = [];
  const top = recipesDirectory.slice(0, -1);
  let info;
  try { info = lstatSync(join(base, top)); } catch { return { files, errors }; }
  if (info.isSymbolicLink() || !info.isDirectory()) return { files, errors: [{ path: top, message: `${label}的此項目是符號連結或不是資料夾` }] };
  let total = 0;
  /** 已出現的小寫路徑，用來攔截只差大小寫的重複。 */
  const lowered = new Set<string>();
  const visit = (directory: string, depth: number) => {
    if (depth > maxDepth) { errors.push({ path: directory, message: `${label}的範本資料夾超過 ${maxDepth} 層` }); return; }
    let entries;
    try { entries = readdirSync(join(base, directory), { withFileTypes: true }); } catch { errors.push({ path: directory, message: `${label}的此資料夾無法讀取` }); return; }
    for (const entry of entries.sort((a, b) => byPath(a.name, b.name))) {
      const path = `${directory}/${entry.name}`;
      if (!isUpgradeSegment(entry.name) || path.length > maxUpgradePathLength) {
        errors.push({ path: `${directory}/(名稱不合法)`, message: `${label}的檔名只能使用英數字與 . _ -，路徑不超過 ${maxUpgradePathLength} 字` });
        continue;
      }
      if (lowered.has(path.toLowerCase())) {
        errors.push({ path, message: `${label}有只差大小寫的重複項目，不分大小寫的檔案系統上會互相覆蓋` });
        continue;
      }
      lowered.add(path.toLowerCase());
      if (entry.isSymbolicLink()) errors.push({ path, message: `${label}的此項目是符號連結；升級不跟隨符號連結` });
      else if (entry.isDirectory()) visit(path, depth + 1);
      else if (!entry.isFile()) errors.push({ path, message: `${label}的此項目不是一般檔案` });
      else {
        const result = readPlain({ base, path, label });
        if ('message' in result) errors.push(result);
        else { total += Buffer.byteLength(result.text); files.set(path, result.text); }
      }
    }
  };
  visit(top, 1);
  if (files.size > maxRecipeFiles) errors.push({ path: top, message: `${label}的範本檔案超過 ${maxRecipeFiles} 個` });
  if (total > maxRecipeBytes) errors.push({ path: top, message: `${label}的範本檔案合計超過 4 MiB` });
  return { files: new Map([...files].sort(([a], [b]) => byPath(a, b))), errors };
}

/** 升級來源。 */
export interface UpgradeSource {
  /** 來源 conventions.json 原文。 */ conventionsText: string;
  /** 來源範本（專案相對路徑 → 文字）。 */ recipes: Map<string, string>;
  /** 來源 .studio 內未使用的項目。 */ ignored: Skipped[];
}

/** 讀取升級來源：from 本身可以是使用者指定的連結（以 stat 判斷為資料夾），其下的 .studio、conventions.json 與 recipes 一律不跟隨連結；.studio 以外的內容完全不讀取。 @param input 已解析的來源資料夾絕對路徑。 @returns 來源或錯誤。 */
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
  } else conventionsText = conventions.text;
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
  if (errors.length) return fail(errors);
  /** 名稱不合法者以固定文字呈現，排序後保持穩定。 */
  ignored.sort((a, b) => byPath(a.path, b.path));
  return { value: { conventionsText, recipes: tree.files, ignored }, errors };
}

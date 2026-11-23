/** @file 指令列共用的專案讀取：可能不存在的檔案、一般檔案、範本資料夾與規範核准檢查；只讀取，不寫入。 */
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createReader, parentState, type FileListing } from './files';
import { checkLock, lockPath, recipesDirectory } from './lock';
import { parseLock, type ConfigError } from './validation';

/** 讀取可能不存在的檔案。 @param path 絕對路徑。 @returns 文字；不存在時為 null。 */
export function readOptional(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** 列出有 recipe.json 的範本代號。 @param files 專案檔案清單。 @returns 排序後的範本代號。 */
export function recipeIds(files: readonly string[]): string[] {
  return files
    .filter(path => path.startsWith(recipesDirectory))
    .map(path => path.slice(recipesDirectory.length).split('/'))
    .filter(parts => parts.length === 2 && parts[1] === 'recipe.json')
    .map(parts => parts[0])
    .sort();
}

/** 讀取一個範本資料夾的所有檔案，鍵為相對於範本資料夾的路徑。經 createReader 讀取：上層資料夾是符號連結、不存在或含二進位內容的檔案不讀取、不列入（列檔之後才被換成連結也不會讀到專案外）。 @param input 專案根目錄、範本代號與檔案清單。 @returns 範本資料夾內容。 */
export function readRecipeFiles({ root, id, files }: { root: string; id: string; files: readonly string[] }): Map<string, string> {
  const prefix = `${recipesDirectory}${id}/`;
  const read = createReader({ root });
  const result = new Map<string, string>();
  for (const path of files) {
    if (!path.startsWith(prefix)) continue;
    const item = read(path);
    if ('text' in item) result.set(path.slice(prefix.length), item.text);
  }
  return result;
}

/** 確認規範與範本已由負責人 lock；回傳未核准的原因。 @param input 專案根目錄、規範原文與檔案清單。 @returns 錯誤；空陣列代表已核准。 */
export function approvalErrors({ root, conventionsText, listing }: { root: string; conventionsText: string; listing: FileListing }): ConfigError[] {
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

/** 讀取專案內的一般檔案；不存在、符號連結、上層資料夾是符號連結或非一般檔案回傳 null。 @param input 專案根目錄與相對路徑。 @returns 檔案文字或 null。 */
export function readRegularFile({ root, path }: { root: string; path: string }): string | null {
  if (parentState({ root })(path) !== 'ok') return null;
  try {
    if (!lstatSync(join(root, path)).isFile()) return null;
    return readFileSync(join(root, path), 'utf8');
  } catch {
    return null;
  }
}

/** 判斷專案內路徑是否已存在（含符號連結與資料夾）。 @param input 專案根目錄與相對路徑。 @returns 是否存在。 */
export function pathExists({ root, path }: { root: string; path: string }): boolean {
  try {
    lstatSync(join(root, path));
    return true;
  } catch {
    return false;
  }
}

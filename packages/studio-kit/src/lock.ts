/** @file 規範檔與固定檔的雜湊、lock 比對與產生；純函式，讀寫檔案由 CLI 負責。 */
import { createHash } from 'node:crypto';
import type { Finding, TextOf } from './types';
import type { Lock } from './validation';

/** 鎖定紀錄在專案中的固定位置。 */
export const lockPath = '.studio/lock.json';
/** 規範檔在專案中的固定位置。 */
export const conventionsPath = '.studio/conventions.json';
/** 範本資料夾；底下所有檔案都納入 lock，避免 AI 修改範本繞過規範。 */
export const recipesDirectory = '.studio/recipes/';

/** 計算 LF 正規化後的 sha256，避免 Windows 換行設定造成誤報。 @param text 檔案文字。 @returns 十六進位雜湊。 */
export function hashText(text: string): string {
  return createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
}

/** 確認規範檔與範本檔都與 lock 紀錄一致；不一致代表未經負責人確認。 @param input 規範原文、lock 與範本檔（專案相對路徑 → 文字）。 @returns lock 問題。 */
export function checkLock({ conventionsText, lock, recipes = new Map() }: { conventionsText: string; lock: Lock | null; recipes?: ReadonlyMap<string, string> }): Finding[] {
  if (!lock) return [{ rule: 'lock', path: lockPath, message: '尚未建立 .studio/lock.json，請由負責人確認規範後執行 studio lock' }];
  const findings: Finding[] = [];
  if (lock.conventions !== hashText(conventionsText)) findings.push({ rule: 'lock', path: conventionsPath, message: '規範檔已修改，需經負責人確認後重新執行 studio lock' });
  const paths = [...new Set([...Object.keys(lock.recipes), ...recipes.keys()])].sort();
  for (const path of paths) {
    const source = recipes.get(path);
    const recorded = Object.hasOwn(lock.recipes, path) ? lock.recipes[path] : undefined;
    if (source === undefined || recorded !== hashText(source)) findings.push({ rule: 'lock', path, message: '範本已修改，需經負責人確認後重新執行 studio lock' });
  }
  return findings;
}

/** 確認固定檔存在且內容與 lock 紀錄一致；尚未 lock 時只檢查是否存在，避免同一個原因重複回報。列檔階段略過的檔案（符號連結、過大）無法核對，回報略過原因而不是缺少。 @param input 固定檔清單、lock、專案檔案、略過清單與讀檔函式。 @returns 固定檔問題。 */
export function checkFixed({ fixed, lock, files, skipped = new Map(), text }: {
  fixed: readonly string[]; lock: Lock | null; files: ReadonlySet<string>; skipped?: ReadonlyMap<string, string>; text: TextOf;
}): Finding[] {
  const findings: Finding[] = [];
  for (const path of fixed) {
    if (!files.has(path)) {
      const reason = skipped.get(path);
      findings.push({ rule: 'fixed', path, message: reason === undefined ? '缺少固定檔' : `固定檔無法核對（${reason}）` });
      continue;
    }
    const source = text(path);
    if (source === undefined || !lock) continue;
    if (lock.fixed[path] !== hashText(source)) findings.push({ rule: 'fixed', path, message: '固定檔不可修改；需要調整時請由負責人更新後重新執行 studio lock' });
  }
  return findings;
}

/** 依目前規範、固定檔與範本檔產生 lock 內容。 @param input 規範原文、固定檔文字、範本檔文字、工具版本與時間。 @returns lock 物件。 */
export function createLock({ conventionsText, fixedTexts, recipeTexts = {}, tool, now }: {
  conventionsText: string; fixedTexts: Readonly<Record<string, string>>; recipeTexts?: Readonly<Record<string, string>>; tool: string; now: Date;
}): Lock {
  /** 依路徑排序並計算雜湊，讓 lock 內容穩定。 */
  const hashAll = (texts: Readonly<Record<string, string>>) => Object.fromEntries(Object.keys(texts).sort().map(path => [path, hashText(texts[path])]));
  return { schemaVersion: 1, tool, lockedAt: now.toISOString(), conventions: hashText(conventionsText), fixed: hashAll(fixedTexts), recipes: hashAll(recipeTexts) };
}

/** @file 檔名與資料夾名稱規則；純函式，只看路徑字串，不讀檔。 */
import { posix } from 'node:path';
import { globMatcher } from './glob';
import type { Finding } from './types';
import type { NamingRule, NamingStyle } from './validation';

/** 各命名風格的正規式，與設計文件第 2 節定義一致。 */
export const namingPatterns: Record<NamingStyle, RegExp> = {
  'kebab-case': /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
  PascalCase: /^[A-Z][A-Za-z0-9]*$/,
  camelCase: /^[a-z][A-Za-z0-9]*$/,
  snake_case: /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/,
};

/** 取出要檢查的檔名主體；以 . 開頭的檔名（.editorconfig 等）屬工具設定，不檢查，回傳 null。 @param input 檔名與取法。 @returns 主體或 null。 */
export function nameStem({ name, stem }: { name: string; stem: NamingRule['stem'] }): string | null {
  if (name.startsWith('.')) return null;
  if (stem === 'full') {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(0, dot) : name;
  }
  return name.split('.')[0];
}

/** 列出所有檔案的上層資料夾（不含專案根目錄），供資料夾命名與必要資料夾檢查使用。 @param files 專案相對路徑。 @returns 排序後的資料夾路徑。 */
export function directoriesOf(files: readonly string[]): string[] {
  const directories = new Set<string>();
  for (const file of files) {
    let directory = posix.dirname(file);
    while (directory !== '.' && !directories.has(directory)) {
      directories.add(directory);
      directory = posix.dirname(directory);
    }
  }
  return [...directories].sort();
}

/** 檢查每條命名規則；同一路徑符合多條規則時逐條回報。 @param input 規則與要檢查的檔案。 @returns 命名問題。 */
export function checkNaming({ rules, files }: { rules: readonly NamingRule[]; files: readonly string[] }): Finding[] {
  const findings: Finding[] = [];
  const directories = directoriesOf(files);
  for (const rule of rules) {
    const matches = globMatcher(rule.include);
    const isDirectory = rule.target === 'directory';
    for (const path of isDirectory ? directories : files) {
      if (!matches(path)) continue;
      const name = posix.basename(path);
      const subject = isDirectory ? (name.startsWith('.') ? null : name) : nameStem({ name, stem: rule.stem });
      if (subject === null) continue;
      const styleOk = !rule.style || namingPatterns[rule.style].test(subject);
      const patternOk = !rule.pattern || new RegExp(rule.pattern).test(subject);
      if (styleOk && patternOk) continue;
      const expected = [rule.style, rule.pattern && `/${rule.pattern}/`].filter(Boolean).join(' 且符合 ');
      findings.push({ rule: 'naming', path, message: rule.message ?? `${isDirectory ? '資料夾名稱' : '檔名'}「${subject}」須使用 ${expected}` });
    }
  }
  return findings;
}

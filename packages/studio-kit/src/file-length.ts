/** @file 單一程式檔行數檢查：超過上限（預設 1000 行）只回報警告，提醒依職責拆分，不影響檢查結果；純函式，只比對呼叫端提供的檔案文字。 */
import { globMatcher } from './glob';
import type { Finding, TextOf } from './types';
import type { FileLengthAdapter } from './validation';

/** 計算行數；檔案結尾的換行不算多一行。 @param source 檔案內容。 @returns 行數。 */
export function countLines(source: string): number {
  if (source === '') return 0;
  const lines = source.split(/\r?\n/);
  return lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
}

/** 檢查設定範圍內的檔案行數。 @param input 設定、要檢查的檔案與讀檔函式。 @returns 警告清單。 */
export function checkFileLength({ adapter, files, text }: { adapter: FileLengthAdapter; files: readonly string[]; text: TextOf }): Finding[] {
  const matches = globMatcher(adapter.include);
  const findings: Finding[] = [];
  for (const path of files) {
    if (!matches(path)) continue;
    const source = text(path);
    if (source === undefined) continue;
    const lines = countLines(source);
    if (lines <= adapter.maxLines) continue;
    findings.push({
      rule: 'file-length',
      path,
      severity: 'warning',
      message: `檔案有 ${lines} 行，超過單檔 ${adapter.maxLines} 行的原則上限；請依職責拆分成較小的檔案（警告，不影響檢查結果）`,
    });
  }
  return findings;
}

/** @file 檔頭格式與禁止寫法；純函式，只比對呼叫端提供的檔案文字。 */
import { globMatcher } from './glob';
import type { Finding, TextOf } from './types';
import type { ContentRule, HeaderRule } from './validation';

/** 同一檔案同一條禁止寫法最多回報的筆數，避免大量重複訊息淹沒輸出。 */
export const maxContentFindings = 20;

/** 去掉 UTF-8 BOM 後以不含 m 旗標的正規式比對檔案開頭。 @param input 規則、檔案與讀檔函式。 @returns 檔頭問題。 */
export function checkHeaders({ rules, files, text }: { rules: readonly HeaderRule[]; files: readonly string[]; text: TextOf }): Finding[] {
  const findings: Finding[] = [];
  for (const rule of rules) {
    const matches = globMatcher(rule.include);
    const pattern = new RegExp(rule.pattern);
    for (const path of files) {
      if (!matches(path)) continue;
      const source = text(path);
      if (source === undefined) continue;
      if (!pattern.test(source.replace(/^﻿/, ''))) findings.push({ rule: 'headers', path, line: 1, message: rule.message });
    }
  }
  return findings;
}

/** 逐行比對禁止寫法，每個符合的行回報一筆。 @param input 規則、檔案與讀檔函式。 @returns 禁止寫法問題。 */
export function checkContent({ rules, files, text }: { rules: readonly ContentRule[]; files: readonly string[]; text: TextOf }): Finding[] {
  const findings: Finding[] = [];
  for (const rule of rules) {
    const matches = globMatcher(rule.include);
    const pattern = new RegExp(rule.forbid, rule.flags ?? '');
    for (const path of files) {
      if (!matches(path)) continue;
      const source = text(path);
      if (source === undefined) continue;
      const lines = source.split(/\r?\n/);
      let count = 0;
      for (let index = 0; index < lines.length && count < maxContentFindings; index++) {
        if (!pattern.test(lines[index])) continue;
        findings.push({ rule: 'content', path, line: index + 1, message: rule.message });
        count++;
      }
    }
  }
  return findings;
}

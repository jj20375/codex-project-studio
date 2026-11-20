/** @file 在目標檔案的 studio:<代號> 標記上方插入程式碼；純函式。標記找不到或重複時不硬改，交給手動處理。 */

/** 單段插入的結果。 */
export type InsertResult =
  | { status: 'inserted'; text: string }
  | { status: 'exists' }
  | { status: 'manual'; reason: string };

/** 跳脫正規式特殊字元。 @param value 原文。 @returns 跳脫後文字。 */
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 計算插入結果：內容已存在則略過；標記恰好一行則插在其上方並套用其縮排；否則交給手動處理。 @param input 目標檔內容、標記與要插入的內容。 @returns 插入結果。 */
export function planInsert({ text, marker, insert }: { text: string; marker: string; insert: string }): InsertResult {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const insertLines = insert.split(/\r?\n/);
  const wanted = insertLines.map(line => line.trim());
  const existing = lines.map(line => line.trim());
  for (let start = 0; start + wanted.length <= existing.length; start++) {
    if (wanted.every((line, offset) => existing[start + offset] === line)) return { status: 'exists' };
  }
  const pattern = new RegExp(`${escapeRegex(marker)}(?![a-z0-9-])`);
  const hits = lines.flatMap((line, index) => (pattern.test(line) ? [index] : []));
  if (hits.length === 0) return { status: 'manual', reason: `找不到標記 ${marker}` };
  if (hits.length > 1) return { status: 'manual', reason: `標記 ${marker} 出現 ${hits.length} 次` };
  const index = hits[0];
  const indent = /^[ \t]*/.exec(lines[index])?.[0] ?? '';
  lines.splice(index, 0, ...insertLines.map(line => (line.length ? indent + line : line)));
  return { status: 'inserted', text: lines.join(newline) };
}

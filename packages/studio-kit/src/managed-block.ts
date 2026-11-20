/** @file AGENTS.md／CLAUDE.md 的管理區塊：只改寫開始與結束標記之間的內容，區塊外的手寫內容不動；標記不成對時不硬改。純函式。 */

/** 管理區塊開始標記；舊版說明文字不同的開始標記也視為同一區塊。 */
export const blockBegin = '<!-- studio:begin 由 studio sync 產生，請勿手動修改；要調整請改 .studio/conventions.json 後執行 studio sync -->';
/** 管理區塊結束標記。 */
export const blockEnd = '<!-- studio:end -->';

/** 套用管理區塊的結果。 */
export type BlockResult = { status: 'create' | 'update' | 'unchanged'; text: string } | { status: 'manual'; reason: string };

/** 組成含標記的完整區塊（不含結尾換行）。 @param body 區塊內容。 @returns 區塊文字。 */
export function renderBlock(body: string): string {
  return `${blockBegin}\n${body}\n${blockEnd}`;
}

/** 把區塊寫進檔案文字：不存在則新建、沒有標記則插在開頭、唯一一組標記則替換；沿用原檔換行。 @param input 目前檔案文字（不存在為 null）與區塊內容。 @returns 套用結果。 */
export function applyManagedBlock({ text, body }: { text: string | null; body: string }): BlockResult {
  const block = renderBlock(body);
  if (text === null) return { status: 'create', text: `${block}\n` };
  if (text.trim() === '') return { status: 'update', text: `${block}\n` };
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const blockLines = block.split('\n');
  const begins = lines.flatMap((line, index) => (line.trim().startsWith('<!-- studio:begin') ? [index] : []));
  const ends = lines.flatMap((line, index) => (line.trim() === blockEnd ? [index] : []));
  if (!begins.length && !ends.length) return { status: 'update', text: [...blockLines, '', ...lines].join(newline) };
  if (begins.length !== 1 || ends.length !== 1 || ends[0] < begins[0]) {
    return { status: 'manual', reason: '管理區塊標記不成對或出現多組，請手動整理後再執行 studio sync' };
  }
  const current = lines.slice(begins[0], ends[0] + 1);
  if (current.length === blockLines.length && current.every((line, index) => line === blockLines[index])) return { status: 'unchanged', text };
  lines.splice(begins[0], ends[0] - begins[0] + 1, ...blockLines);
  return { status: 'update', text: lines.join(newline) };
}

/** 判斷檔案中的區塊是否與應有內容一致。 @param input 目前檔案文字與區塊內容。 @returns 是否已是最新。 */
export function blockIsCurrent({ text, body }: { text: string | null; body: string }): boolean {
  return applyManagedBlock({ text, body }).status === 'unchanged';
}

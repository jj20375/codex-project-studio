/** @file 產生並合併 Claude Code 的 studio hook 設定；純函式，只替換 sync 管理的項目，其他設定、使用者 hook 與鍵順序原樣保留。 */

/** Claude Code 專案設定檔位置。 */
export const claudeSettingsPath = '.claude/settings.json';
/** 以 CLAUDE_PROJECT_DIR 定位工具，無論 Claude Code 在哪個子資料夾都能執行。 */
const scriptPath = '"$CLAUDE_PROJECT_DIR/.studio/studio.mjs"';
/** 編輯後檢查該檔案的指令。 */
export const postEditCommand = `node ${scriptPath} hook claude-post-edit`;
/** 結束回合前檢查變動檔案的指令。 */
export const stopCommand = `node ${scriptPath} hook claude-stop`;

/** settings.json 中的一個 hook 項目。 */
export interface HookEntry {
  /** 觸發的工具名稱樣式；Stop 事件不需要。 */ matcher?: string;
  /** 要執行的指令。 */ hooks: Array<{ type: 'command'; command: string }>;
}

/** 合併結果。 */
export type SettingsResult = { status: 'create' | 'update' | 'unchanged'; text: string } | { status: 'manual'; reason: string };

/** sync 管理的兩個事件。 */
const events = ['PostToolUse', 'Stop'] as const;

/** sync 應寫入的 hook 項目。 @returns 兩個事件各一個項目。 */
export function studioHookEntries(): { PostToolUse: HookEntry; Stop: HookEntry } {
  return {
    PostToolUse: { matcher: 'Edit|Write|MultiEdit', hooks: [{ type: 'command', command: postEditCommand }] },
    Stop: { hooks: [{ type: 'command', command: stopCommand }] },
  };
}

/** 判斷值是否為一般物件。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 判斷 hook 項目是否由 sync 管理：任一指令呼叫 .studio/studio.mjs 的 hook 子指令。 @param entry settings.json 中的項目。 @returns 是否由 sync 管理。 */
export function isStudioEntry(entry: unknown): boolean {
  if (!isRecord(entry) || !Array.isArray(entry.hooks)) return false;
  return entry.hooks.some(hook => isRecord(hook) && typeof hook.command === 'string' && /\.studio\/studio\.mjs"?\s+hook\s/.test(hook.command));
}

/** 解析 settings.json；無法使用時回傳原因。 @param text 檔案文字。 @returns 設定物件或原因。 */
function parseSettings(text: string): Record<string, unknown> | { reason: string } {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { reason: '.claude/settings.json 不是合法的 JSON，請修正後再執行 studio sync' };
  }
  if (!isRecord(value)) return { reason: '.claude/settings.json 的根節點必須是物件' };
  if (value.hooks !== undefined && !isRecord(value.hooks)) return { reason: '.claude/settings.json 的 hooks 必須是物件' };
  for (const event of events) {
    const list = isRecord(value.hooks) ? value.hooks[event] : undefined;
    if (list !== undefined && !Array.isArray(list)) return { reason: `.claude/settings.json 的 hooks.${event} 必須是陣列` };
  }
  return value;
}

/** 判斷 settings.json 中 sync 管理的項目是否恰好為應有的項目。 @param text 檔案文字（不存在為 null）。 @returns 是否已是最新。 */
export function claudeSettingsIsCurrent(text: string | null): boolean {
  if (text === null) return false;
  const settings = parseSettings(text);
  if ('reason' in settings) return false;
  const hooks = isRecord(settings.hooks) ? settings.hooks : {};
  const expected = studioHookEntries();
  return events.every(event => {
    const list = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    const managed = list.filter(isStudioEntry);
    return managed.length === 1 && JSON.stringify(managed[0]) === JSON.stringify(expected[event]);
  });
}

/** 把 studio hook 合併進 settings.json：移除舊的 sync 項目再附加應有項目；已是最新時不改寫，保留原本格式。 @param text 檔案文字（不存在為 null）。 @returns 合併結果。 */
export function mergeClaudeSettings(text: string | null): SettingsResult {
  const entries = studioHookEntries();
  if (text === null) return { status: 'create', text: `${JSON.stringify({ hooks: { PostToolUse: [entries.PostToolUse], Stop: [entries.Stop] } }, null, 2)}\n` };
  const settings = parseSettings(text);
  if ('reason' in settings) return { status: 'manual', reason: String(settings.reason) };
  if (claudeSettingsIsCurrent(text)) return { status: 'unchanged', text };
  const hooks: Record<string, unknown> = isRecord(settings.hooks) ? { ...settings.hooks } : {};
  for (const event of events) {
    const list = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    hooks[event] = [...list.filter(entry => !isStudioEntry(entry)), entries[event]];
  }
  return { status: 'update', text: `${JSON.stringify({ ...settings, hooks }, null, 2)}\n` };
}

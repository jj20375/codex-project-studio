/** @file 產生並合併 Claude Code 的 studio hook 設定；純函式，只移除 sync 管理的 hook 指令，其他設定、使用者 hook 與鍵順序原樣保留。 */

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

/** 解析結果：成功時為設定物件，失敗時為給使用者看的原因（與設定內容的鍵名無關，避免誤判）。 */
type ParsedSettings = { ok: true; settings: Record<string, unknown> } | { ok: false; reason: string };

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

/** 判斷單一 hook 指令是否由 sync 管理：指令呼叫 .studio/studio.mjs 的 hook 子指令。 @param hook settings.json 中的單一 hook。 @returns 是否由 sync 管理。 */
function isStudioHook(hook: unknown): boolean {
  return isRecord(hook) && typeof hook.command === 'string' && /\.studio\/studio\.mjs"?\s+hook\s/.test(hook.command);
}

/** 判斷 hook 項目是否「純由」sync 管理：所有 hook 都是 studio 的（且至少一個）。混有使用者 hook 的項目不算。 @param entry settings.json 中的項目。 @returns 是否純 studio 項目。 */
export function isStudioEntry(entry: unknown): boolean {
  if (!isRecord(entry) || !Array.isArray(entry.hooks) || entry.hooks.length === 0) return false;
  return entry.hooks.every(isStudioHook);
}

/** 判斷項目是否含有任一 studio hook（含混合項目）。 @param entry settings.json 中的項目。 @returns 是否含 studio hook。 */
function hasStudioHook(entry: unknown): boolean {
  return isRecord(entry) && Array.isArray(entry.hooks) && entry.hooks.some(isStudioHook);
}

/** 移除項目中的 studio hook，保留 matcher 與其他欄位與使用者 hook；若移除後 hooks 變空則回傳 null（整個項目丟棄）。 @param entry settings.json 中的項目。 @returns 移除後的項目，或 null。 */
function stripStudioHooks(entry: unknown): unknown | null {
  if (!hasStudioHook(entry) || !isRecord(entry)) return entry;
  const remaining = (entry.hooks as unknown[]).filter(hook => !isStudioHook(hook));
  return remaining.length === 0 ? null : { ...entry, hooks: remaining };
}

/** 解析 settings.json。 @param text 檔案文字。 @returns 成功的設定物件或失敗原因。 */
function parseSettings(text: string): ParsedSettings {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { ok: false, reason: '.claude/settings.json 不是合法的 JSON，請修正後再執行 studio sync' };
  }
  if (!isRecord(value)) return { ok: false, reason: '.claude/settings.json 的根節點必須是物件' };
  if (value.hooks !== undefined && !isRecord(value.hooks)) return { ok: false, reason: '.claude/settings.json 的 hooks 必須是物件' };
  for (const event of events) {
    const list = isRecord(value.hooks) ? value.hooks[event] : undefined;
    if (list !== undefined && !Array.isArray(list)) return { ok: false, reason: `.claude/settings.json 的 hooks.${event} 必須是陣列` };
  }
  return { ok: true, settings: value };
}

/** 判斷 settings.json 是否已是最新：每個事件中含 studio hook 的項目恰好一個，且為純 studio 項目、內容與應有項目相同（混合項目視為需要更新）。 @param text 檔案文字（不存在為 null）。 @returns 是否已是最新。 */
export function claudeSettingsIsCurrent(text: string | null): boolean {
  if (text === null) return false;
  const parsed = parseSettings(text);
  if (!parsed.ok) return false;
  const hooks = isRecord(parsed.settings.hooks) ? parsed.settings.hooks : {};
  const expected = studioHookEntries();
  return events.every(event => {
    const list = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    const withStudio = list.filter(hasStudioHook);
    return withStudio.length === 1 && isStudioEntry(withStudio[0]) && JSON.stringify(withStudio[0]) === JSON.stringify(expected[event]);
  });
}

/** 把 studio hook 合併進 settings.json：只移除 studio 的 hook 指令，再附加應有項目；已是最新時不改寫，保留原本格式。 @param text 檔案文字（不存在為 null）。 @returns 合併結果。 */
export function mergeClaudeSettings(text: string | null): SettingsResult {
  const entries = studioHookEntries();
  if (text === null) return { status: 'create', text: `${JSON.stringify({ hooks: { PostToolUse: [entries.PostToolUse], Stop: [entries.Stop] } }, null, 2)}\n` };
  const parsed = parseSettings(text);
  if (!parsed.ok) return { status: 'manual', reason: parsed.reason };
  if (claudeSettingsIsCurrent(text)) return { status: 'unchanged', text };
  const settings = parsed.settings;
  const hooks: Record<string, unknown> = isRecord(settings.hooks) ? { ...settings.hooks } : {};
  for (const event of events) {
    const list = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    const kept = list.flatMap(entry => {
      const stripped = stripStudioHooks(entry);
      return stripped === null ? [] : [stripped];
    });
    hooks[event] = [...kept, entries[event]];
  }
  return { status: 'update', text: `${JSON.stringify({ ...settings, hooks }, null, 2)}\n` };
}

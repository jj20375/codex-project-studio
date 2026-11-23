/** @file sync 的變更清單與過期偵測：由規範與範本算出 AGENTS.md、CLAUDE.md、Claude Code hook、pre-commit 的應有內容並與現況比對；純函式，讀檔與 git 狀態由呼叫端提供。 */
import { renderAgentsBody, renderClaudeBody } from './agents-doc';
import { claudeSettingsIsCurrent, claudeSettingsPath, mergeClaudeSettings } from './claude-settings';
import { preCommitPath, preCommitScript, studioHooksPath } from './git-hook';
import { applyManagedBlock, blockIsCurrent } from './managed-block';
import type { Finding } from './types';
import type { Conventions, Recipe } from './validation';

/** git core.hooksPath 的狀態，由呼叫端查詢 git 後提供；existing-hooks 代表未設定但 .git/hooks 已有 hook（或 .git/hooks 是符號連結），設定 hooksPath 會讓它們失效。 */
export type HooksPathState = { kind: 'no-git' } | { kind: 'not-top-level' } | { kind: 'unset' } | { kind: 'existing-hooks'; hooks: string[]; /** .git/hooks 本身是符號連結（例如共用 hook 資料夾）；設定 hooksPath 同樣會讓它失效。 */ linked?: boolean } | { kind: 'value'; value: string };
/** sync 處理的目標。 */
export type SyncTarget = 'agents' | 'claude' | 'claudeHooks' | 'gitHook' | 'hooksPath';
/** 單一目標的狀態。 */
export interface SyncTargetState {
  /** 目標種類。 */ target: SyncTarget;
  /** 檔案路徑；hooksPath 為「git config core.hooksPath」。 */ path: string;
  /** 新增、更新、已是最新、需要手動處理或略過。 */ status: 'create' | 'update' | 'unchanged' | 'manual' | 'skipped';
  /** 需要手動處理或略過的原因。 */ reason?: string;
}
/** 目標路徑在檔案系統上的事實，由呼叫端以 lstat／realpath 查詢後提供，讓本模組與引擎維持純函式。 */
export interface SyncTargetInfo {
  /** 路徑存在但不是一般檔案（符號連結、資料夾）時的原因；sync 無法安全寫入，也不能透過連結判斷內容是否最新。 */ unusable: string | null;
  /** CLAUDE.md 是指向本專案 AGENTS.md 的符號連結；Claude Code 會直接讀到 AGENTS.md，視為已滿足。 */ linksToAgents: boolean;
}
/** sync 的變更清單；create／edits 交給 applyPlan 寫入。 */
export interface SyncPlan {
  /** 每個已啟用目標的狀態，依固定順序。 */ targets: SyncTargetState[];
  /** 要新增的檔案。 */ create: Array<{ path: string; text: string }>;
  /** 要修改的檔案與修改前後內容。 */ edits: Array<{ path: string; before: string; after: string }>;
}

/** 回報中代表 git 設定的路徑名稱。 */
export const hooksPathLabel = 'git config core.hooksPath';
/** 沒有提供檔案系統事實時的預設值：每個路徑都視為一般檔案或不存在。 */
const regularTarget = (): SyncTargetInfo => ({ unusable: null, linksToAgents: false });
/** CLAUDE.md 連結到 AGENTS.md 時的說明。 */
const linkedReason = 'CLAUDE.md 連結到 AGENTS.md';

/** 不可用目標的處理方式；sync 與 check 共用，讓使用者知道改成一般檔案或關閉該項，而不是一直被要求執行 sync。 @param input 原因與 conventions.json 中 sync 的欄位名稱。 @returns 說明。 */
function unusableAdvice({ reason, key }: { reason: string; key: string }): string {
  return `${reason}，studio sync 無法管理；請改為一般檔案，或在 conventions.json 的 sync 關閉此項（例如 "${key}": false）`;
}

/** pre-commit 是否為最新：逐位元組比對，不正規化 CRLF，因為 CRLF 會讓 shebang 失效、git 無法執行。 @param text 目前內容。 @returns 是否最新。 */
function preCommitIsCurrent(text: string | null): boolean {
  return text === preCommitScript;
}

/** 依規範算出變更清單；規範沒有 sync 時回傳 null。 @param input 規範、可用範本、讀檔函式、hooksPath 狀態，以及目標路徑的檔案系統事實（不是一般檔案的改為手動處理，避免寫入符號連結或資料夾失敗）。 @returns 變更清單或 null。 */
export function planSync({ conventions, recipes, readText, hooksPath, targetInfo = regularTarget }: {
  conventions: Conventions; recipes: readonly Recipe[]; readText: (path: string) => string | null; hooksPath: HooksPathState; targetInfo?: (path: string) => SyncTargetInfo;
}): SyncPlan | null {
  const settings = conventions.sync;
  if (!settings) return null;
  const plan: SyncPlan = { targets: [], create: [], edits: [] };
  /** 依計算結果記錄狀態與寫入項目。 */
  const record = ({ target, path, before, result }: {
    target: SyncTarget; path: string; before: string | null;
    result: { status: 'create' | 'update' | 'unchanged'; text: string } | { status: 'manual'; reason: string };
  }) => {
    const info = targetInfo(path);
    if (target === 'claude' && info.linksToAgents) {
      plan.targets.push({ target, path, status: 'unchanged', reason: linkedReason });
      return;
    }
    if (info.unusable) {
      plan.targets.push({ target, path, status: 'manual', reason: unusableAdvice({ reason: info.unusable, key: target }) });
      return;
    }
    if (result.status === 'manual') {
      plan.targets.push({ target, path, status: 'manual', reason: result.reason });
      return;
    }
    plan.targets.push({ target, path, status: result.status });
    if (result.status === 'create') plan.create.push({ path, text: result.text });
    if (result.status === 'update' && before !== null) plan.edits.push({ path, before, after: result.text });
  };
  if (settings.agents) {
    const before = readText('AGENTS.md');
    record({ target: 'agents', path: 'AGENTS.md', before, result: applyManagedBlock({ text: before, body: renderAgentsBody({ conventions, recipes }) }) });
  }
  if (settings.claude) {
    const before = readText('CLAUDE.md');
    record({ target: 'claude', path: 'CLAUDE.md', before, result: applyManagedBlock({ text: before, body: renderClaudeBody({ hooks: settings.claudeHooks }) }) });
  }
  if (settings.claudeHooks) {
    const before = readText(claudeSettingsPath);
    record({ target: 'claudeHooks', path: claudeSettingsPath, before, result: mergeClaudeSettings(before) });
  }
  if (settings.gitHook) {
    const before = readText(preCommitPath);
    const status = before === null ? 'create' : preCommitIsCurrent(before) ? 'unchanged' : 'update';
    record({ target: 'gitHook', path: preCommitPath, before, result: { status, text: status === 'unchanged' ? (before as string) : preCommitScript } });
    if (hooksPath.kind === 'no-git') plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'skipped', reason: '不是 git repo' });
    else if (hooksPath.kind === 'not-top-level') plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'manual', reason: '專案根目錄不是 git repo 的頂層，請手動設定 pre-commit hook 執行 node .studio/studio.mjs check --staged' });
    else if (hooksPath.kind === 'unset') plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'create' });
    else if (hooksPath.kind === 'existing-hooks') {
      const where = hooksPath.linked
        ? `.git/hooks 是符號連結${hooksPath.hooks.length ? `（含 ${hooksPath.hooks.join('、')}）` : ''}`
        : `.git/hooks 已有 ${hooksPath.hooks.join('、')}`;
      plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'manual', reason: `${where}；設定 core.hooksPath 會停用它們。請把這些 hook 複製到 .studio/hooks 後手動執行 git config core.hooksPath .studio/hooks，或在既有 pre-commit 加入 node .studio/studio.mjs check --staged` });
    } else if (hooksPath.value === studioHooksPath) plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'unchanged' });
    else plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'manual', reason: `core.hooksPath 已設為 ${hooksPath.value}；請在既有的 pre-commit hook 中加入 node .studio/studio.mjs check --staged` });
  }
  return plan;
}

/** 過期偵測：規範宣告 sync 時，比對各已啟用目標的應有內容。 @param input 規範、可用範本、讀檔函式與目標路徑的檔案系統事實（不是一般檔案的回報處理方式，不透過連結判斷內容）。 @returns sync 規則的問題。 */
export function syncFindings({ conventions, recipes, readText, targetInfo = regularTarget }: {
  conventions: Conventions; recipes: readonly Recipe[]; readText: (path: string) => string | null; targetInfo?: (path: string) => SyncTargetInfo;
}): Finding[] {
  const settings = conventions.sync;
  if (!settings) return [];
  const findings: Finding[] = [];
  const stale = 'studio 規範區塊已過期，請執行 studio sync';
  const checks: Array<{ key: SyncTarget; enabled: boolean; path: string; current: (text: string | null) => boolean; message: string }> = [
    { key: 'agents', enabled: settings.agents, path: 'AGENTS.md', current: text => blockIsCurrent({ text, body: renderAgentsBody({ conventions, recipes }) }), message: stale },
    { key: 'claude', enabled: settings.claude, path: 'CLAUDE.md', current: text => blockIsCurrent({ text, body: renderClaudeBody({ hooks: settings.claudeHooks }) }), message: stale },
    { key: 'claudeHooks', enabled: settings.claudeHooks, path: claudeSettingsPath, current: claudeSettingsIsCurrent, message: 'studio 的 Claude Code hook 設定已過期，請執行 studio sync' },
    { key: 'gitHook', enabled: settings.gitHook, path: preCommitPath, current: preCommitIsCurrent, message: 'pre-commit hook 已過期，請執行 studio sync' },
  ];
  for (const { key, enabled, path, current, message } of checks) {
    if (!enabled) continue;
    const info = targetInfo(path);
    if (key === 'claude' && info.linksToAgents) continue;
    if (info.unusable) findings.push({ rule: 'sync', path, message: `${path} ${unusableAdvice({ reason: info.unusable, key })}` });
    else if (!current(readText(path))) findings.push({ rule: 'sync', path, message });
  }
  return findings;
}

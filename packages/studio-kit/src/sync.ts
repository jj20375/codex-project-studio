/** @file sync 的變更清單與過期偵測：由規範與範本算出 AGENTS.md、CLAUDE.md、Claude Code hook、pre-commit 的應有內容並與現況比對；純函式，讀檔與 git 狀態由呼叫端提供。 */
import { renderAgentsBody, renderClaudeBody } from './agents-doc';
import { claudeSettingsIsCurrent, claudeSettingsPath, mergeClaudeSettings } from './claude-settings';
import { preCommitPath, preCommitScript, studioHooksPath } from './git-hook';
import { applyManagedBlock, blockIsCurrent } from './managed-block';
import type { Finding } from './types';
import type { Conventions, Recipe } from './validation';

/** git core.hooksPath 的狀態，由呼叫端查詢 git 後提供。 */
export type HooksPathState = { kind: 'no-git' } | { kind: 'not-top-level' } | { kind: 'unset' } | { kind: 'value'; value: string };
/** sync 處理的目標。 */
export type SyncTarget = 'agents' | 'claude' | 'claudeHooks' | 'gitHook' | 'hooksPath';
/** 單一目標的狀態。 */
export interface SyncTargetState {
  /** 目標種類。 */ target: SyncTarget;
  /** 檔案路徑；hooksPath 為「git config core.hooksPath」。 */ path: string;
  /** 新增、更新、已是最新、需要手動處理或略過。 */ status: 'create' | 'update' | 'unchanged' | 'manual' | 'skipped';
  /** 需要手動處理或略過的原因。 */ reason?: string;
}
/** sync 的變更清單；create／edits 交給 applyPlan 寫入。 */
export interface SyncPlan {
  /** 每個已啟用目標的狀態，依固定順序。 */ targets: SyncTargetState[];
  /** 要新增的檔案。 */ create: Array<{ path: string; text: string }>;
  /** 要修改的檔案與修改前後內容。 */ edits: Array<{ path: string; before: string; after: string }>;
}

/** 回報中代表 git 設定的路徑名稱。 */
export const hooksPathLabel = 'git config core.hooksPath';

/** 依規範算出變更清單；規範沒有 sync 時回傳 null。 @param input 規範、可用範本、讀檔函式、hooksPath 狀態，以及判斷「路徑存在但不是一般檔案」的函式（回傳原因代表要改為手動處理，避免寫入符號連結或資料夾失敗）。 @returns 變更清單或 null。 */
export function planSync({ conventions, recipes, readText, hooksPath, unusable = () => null }: {
  conventions: Conventions; recipes: readonly Recipe[]; readText: (path: string) => string | null; hooksPath: HooksPathState; unusable?: (path: string) => string | null;
}): SyncPlan | null {
  const settings = conventions.sync;
  if (!settings) return null;
  const plan: SyncPlan = { targets: [], create: [], edits: [] };
  /** 依計算結果記錄狀態與寫入項目。 */
  const record = ({ target, path, before, result }: {
    target: SyncTarget; path: string; before: string | null;
    result: { status: 'create' | 'update' | 'unchanged'; text: string } | { status: 'manual'; reason: string };
  }) => {
    const blocked = unusable(path);
    if (blocked) {
      plan.targets.push({ target, path, status: 'manual', reason: blocked });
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
    const status = before === null ? 'create' : before.replace(/\r\n/g, '\n') === preCommitScript ? 'unchanged' : 'update';
    record({ target: 'gitHook', path: preCommitPath, before, result: { status, text: status === 'unchanged' ? (before as string) : preCommitScript } });
    if (hooksPath.kind === 'no-git') plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'skipped', reason: '不是 git repo' });
    else if (hooksPath.kind === 'not-top-level') plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'manual', reason: '專案根目錄不是 git repo 的頂層，請手動設定 pre-commit hook 執行 node .studio/studio.mjs check --staged' });
    else if (hooksPath.kind === 'unset') plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'create' });
    else if (hooksPath.value === studioHooksPath) plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'unchanged' });
    else plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'manual', reason: `core.hooksPath 已設為 ${hooksPath.value}；請在既有的 pre-commit hook 中加入 node .studio/studio.mjs check --staged` });
  }
  return plan;
}

/** 過期偵測：規範宣告 sync 時，比對各已啟用目標的應有內容。 @param input 規範、可用範本與讀檔函式。 @returns sync 規則的問題。 */
export function syncFindings({ conventions, recipes, readText }: {
  conventions: Conventions; recipes: readonly Recipe[]; readText: (path: string) => string | null;
}): Finding[] {
  const settings = conventions.sync;
  if (!settings) return [];
  const findings: Finding[] = [];
  const stale = '規範區塊已過期，請執行 studio sync';
  if (settings.agents && !blockIsCurrent({ text: readText('AGENTS.md'), body: renderAgentsBody({ conventions, recipes }) })) findings.push({ rule: 'sync', path: 'AGENTS.md', message: `studio ${stale}` });
  if (settings.claude && !blockIsCurrent({ text: readText('CLAUDE.md'), body: renderClaudeBody({ hooks: settings.claudeHooks }) })) findings.push({ rule: 'sync', path: 'CLAUDE.md', message: `studio ${stale}` });
  if (settings.claudeHooks && !claudeSettingsIsCurrent(readText(claudeSettingsPath))) findings.push({ rule: 'sync', path: claudeSettingsPath, message: 'studio 的 Claude Code hook 設定已過期，請執行 studio sync' });
  if (settings.gitHook && readText(preCommitPath)?.replace(/\r\n/g, '\n') !== preCommitScript) findings.push({ rule: 'sync', path: preCommitPath, message: 'pre-commit hook 已過期，請執行 studio sync' });
  return findings;
}

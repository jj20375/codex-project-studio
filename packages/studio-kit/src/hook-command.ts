/** @file Claude Code hook 子指令：編輯後只檢查該檔、結束回合前檢查變動檔案；以結束碼 2 把 AI 可修正的問題回饋給 AI；結束前只剩規範鎖定或 AI 規則同步問題（需由負責人處理）時，以結束碼 1 顯示給使用者、不阻擋；工具本身錯誤也以結束碼 1 回報且不擋 AI。只讀取，不寫入。 */
import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { CliIo } from './cli-types';
import { runCommands } from './commands';
import { checkProject, type EngineResult } from './engine';
import { changedFiles, createReader, findRoot, listFiles, syncTargetInspector, typeScriptLoader } from './files';
import { conventionsPath, lockPath } from './lock';
import { readOptional } from './project-io';
import { buildReport, exitCodeOf, formatText, ruleLabels } from './report';
import { parseClaudeHookInput, type ClaudeHookInput, type RuleId } from './validation';
import { toolVersion } from './version';

/** 支援的 hook 名稱。 */
export const hookNames = ['claude-post-edit', 'claude-stop'] as const;
/** 單一 hook 名稱。 */
export type HookName = (typeof hookNames)[number];
/** 編輯後回饋的問題上限，避免訊息過長。 */
const maxFeedback = 20;
/** AI 無法自行修正的規則：lock 只能由負責人重新鎖定；sync 需執行 studio sync，會寫入 AI 被要求不可修改的 .studio/hooks。 */
const ownerOnlyRules: ReadonlySet<RuleId> = new Set<RuleId>(['lock', 'sync']);

/** 以指定的變動範圍執行引擎。 @param input 專案根目錄與變動清單（null 為完整檢查）。 @returns 引擎結果。 */
function runEngine({ root, changed }: { root: string; changed: string[] | null }): EngineResult {
  const listing = listFiles({ root });
  return checkProject({
    conventionsText: readFileSync(join(root, conventionsPath), 'utf8'),
    lockText: readOptional(join(root, lockPath)),
    files: listing.files,
    skipped: listing.skipped,
    read: createReader({ root }),
    changed,
    loadTypeScript: typeScriptLoader({ root }),
    syncTargetInfo: syncTargetInspector({ root }),
  });
}

/** 編輯後：只檢查剛編輯的檔案，只回報該檔的未核准問題。 @param input 專案根目錄、hook 輸入與輸入輸出。 @returns 結束碼。 */
function postEdit({ root, input, io }: { root: string; input: ClaudeHookInput; io: CliIo }): number {
  const filePath = input.tool_input?.file_path;
  if (!filePath) return 0;
  const target = relative(root, resolve(input.cwd ?? root, filePath)).split(sep).join('/');
  if (!target || target === '..' || target.startsWith('../') || isAbsolute(target) || target === '.studio' || target.startsWith('.studio/')) return 0;
  const result = runEngine({ root, changed: [target] });
  if (result.configErrors.length) {
    io.stderr(`studio：規範設定有誤，請告知負責人：\n${result.configErrors.map(error => `  ${error.path}：${error.message}`).join('\n')}\n`);
    return 2;
  }
  // 警告（例如檔案行數）只提醒，不阻擋編輯
  const problems = result.findings.filter(finding => finding.path === target && !finding.exception && finding.severity !== 'warning');
  if (!problems.length) return 0;
  const lines = problems.slice(0, maxFeedback).map(finding => `  ${ruleLabels[finding.rule]}  ${finding.path}${finding.line ? `:${finding.line}` : ''}  ${finding.message}`);
  io.stderr(`studio 檢查發現 ${target} 不符合專案規範，請修正：\n${lines.join('\n')}\n`);
  return 2;
}

/** 結束回合前：檢查變動檔案並執行標記 changed 的外部指令；這次結束若是被擋下後的重試則放行。只剩規範鎖定或 AI 規則同步問題時回 1（告知使用者、不阻擋），其餘未通過回 2 讓 AI 修正。 @param input 專案根目錄、hook 輸入與輸入輸出。 @returns 結束碼。 */
async function stop({ root, input, io }: { root: string; input: ClaudeHookInput; io: CliIo }): Promise<number> {
  if (input.stop_hook_active) return 0;
  const listing = listFiles({ root });
  let changed: string[] | null = null;
  if (listing.git) {
    const result = changedFiles({ root });
    if (Array.isArray(result)) changed = result;
    else if (result === 'all') changed = listing.files;
  }
  const result = runEngine({ root, changed });
  /** 沒有任何變動時不執行外部指令，避免每次結束回合都跑一輪無關的檢查。 */
  const commands = result.conventions && changed?.length ? await runCommands({ commands: result.conventions.commands, root, changedMode: true }) : [];
  const report = buildReport({ result, commands, mode: changed ? 'changed' : 'full', toolVersion });
  if (exitCodeOf(report) === 0) return 0;
  const unresolved = report.findings.filter(finding => !finding.exception && finding.severity !== 'warning');
  const ownerOnly = unresolved.filter(finding => ownerOnlyRules.has(finding.rule));
  const failedCommands = report.commands.filter(command => command.status !== 'passed').length;
  if (!report.configErrors.length && unresolved.length === ownerOnly.length && failedCommands === 0) {
    const lines = ownerOnly.slice(0, maxFeedback).map(finding => `  ${ruleLabels[finding.rule]}  ${finding.path}  ${finding.message}`);
    io.stderr(`studio：有 ${ownerOnly.length} 項規範鎖定或 AI 規則同步問題需由負責人處理（AI 無法修正，未阻擋本次結束）：\n${lines.join('\n')}\n這些問題只有負責人能確認與處理，AI 不要自行修改規範鎖定或 AI 規則文件（處理方式見 README）。\n`);
    return 1;
  }
  const note = ownerOnly.length ? '其中「規範鎖定」與「AI 規則同步」的問題需由負責人處理，AI 不必修正，請告知使用者。\n' : '';
  io.stderr(`studio 檢查未通過，請修正後再結束：\n${formatText({ report, color: false })}${note}`);
  return 2;
}

/** 執行 hook：讀取 stdin JSON、找專案根目錄後分派；找不到規範時放行。 @param input hook 名稱、輸入輸出與是否輸出堆疊。 @returns 結束碼。 */
export async function runHook({ name, io, debug }: { name: HookName; io: CliIo; debug: boolean }): Promise<number> {
  try {
    const input = parseClaudeHookInput(io.readStdin?.() ?? '');
    if (!input) {
      io.stderr('studio hook：無法解析 Claude Code 傳入的資料，未阻擋本次操作\n');
      return 1;
    }
    const root = findRoot({ start: input.cwd ?? io.cwd });
    if (!root) return 0;
    return name === 'claude-post-edit' ? postEdit({ root, input, io }) : await stop({ root, input, io });
  } catch (error) {
    io.stderr('studio hook 發生未預期的錯誤，未阻擋本次操作\n');
    if (debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    return 1;
  }
}

/** @file 把引擎結果與外部指令結果組成報告，並輸出文字或 JSON；純函式，不讀寫檔案。 */
import type { EngineResult } from './engine';
import type { Finding, Skipped } from './types';
import type { ConfigError, RuleId } from './validation';

/** 報告中略過清單的上限，避免大型專案輸出過長。 */
const maxSkipped = 300;
/** 失敗指令在文字輸出顯示的末尾行數；JSON 保留 50 行。 */
const textTailLines = 20;
/** 訊息與輸出內容的縮排。 */
const indent = '    ';

/** 一個外部檢查指令的執行結果。 */
export interface CommandResult {
  /** conventions 中的指令代號。 */ id: string;
  /** 顯示名稱。 */ name: string;
  /** 實際執行的指令。 */ run: string;
  /** 執行狀態；not-found 與一般失敗分開，提示安裝開發工具。 */ status: 'passed' | 'failed' | 'not-found' | 'timeout';
  /** 子程序結束碼；無法啟動或被訊號終止時為 null。 */ exitCode: number | null;
  /** 執行時間（毫秒）。 */ durationMs: number;
  /** 合併 stdout 與 stderr 的最後 50 行。 */ outputTail: string;
}

/** studio check 的完整報告；--json 直接輸出此物件。 */
export interface CheckReport {
  /** 工具版本。 */ tool: { version: string };
  /** 規範名稱與版本；設定錯誤時為 null。 */ conventions: { name: string; version: string } | null;
  /** 完整檢查或只檢查變動檔案。 */ mode: 'full' | 'changed';
  /** 結束碼為 0 時為 true。 */ ok: boolean;
  /** 規範或 lock 設定錯誤。 */ configErrors: ConfigError[];
  /** 規範問題，含已核准的例外。 */ findings: Finding[];
  /** 外部檢查指令結果。 */ commands: CommandResult[];
  /** 無法檢查的檔案，最多 300 筆。 */ skipped: Skipped[];
  /** 已無對應問題的例外。 */ staleExceptions: Array<{ rule: RuleId; path: string }>;
  /** 補充說明，例如未使用 git 或略過某項檢查。 */ notes: string[];
  /** 因缺少條件而沒有執行的規則；這些規則沒有問題不代表通過。 */ skippedRules: RuleId[];
  /** 規範沒有設定、本來就不適用的選配規則。 */ inactiveRules: RuleId[];
  /** 統計數字。 */ summary: EngineResult['summary'];
}

/** 規則在輸出中的中文名稱。 */
export const ruleLabels: Record<RuleId, string> = {
  lock: '規範鎖定',
  sync: 'AI 規則同步',
  required: '必要項目',
  naming: '命名',
  headers: '檔頭',
  content: '禁止寫法',
  boundaries: '依賴邊界',
  fixed: '固定檔',
  'tsx-duplicate-ui': '重複 UI',
  'vue-duplicate-ui': '重複 UI（Vue）',
  'block-comments': '區塊註解',
  ddl: '資料庫結構',
  'file-length': '檔案行數',
  deploy: '部署',
};

/** 組成報告。 @param input 引擎結果、指令結果、模式與工具版本。 @returns 報告。 */
export function buildReport({ result, commands, mode, toolVersion }: { result: EngineResult; commands: CommandResult[]; mode: CheckReport['mode']; toolVersion: string }): CheckReport {
  const ok = result.configErrors.length === 0 && result.summary.failed === 0 && commands.every(command => command.status === 'passed');
  return {
    tool: { version: toolVersion },
    conventions: result.conventions ? { name: result.conventions.name, version: result.conventions.version } : null,
    mode,
    ok,
    configErrors: result.configErrors,
    findings: result.findings,
    commands,
    skipped: result.skipped.slice(0, maxSkipped),
    staleExceptions: result.staleExceptions,
    notes: result.notes,
    skippedRules: result.skippedRules,
    inactiveRules: result.inactiveRules,
    summary: result.summary,
  };
}

/** 依報告決定結束碼。 @param report 報告。 @returns 0 通過、1 有問題、2 設定錯誤。 */
export function exitCodeOf(report: CheckReport): 0 | 1 | 2 {
  if (report.configErrors.length) return 2;
  return report.ok ? 0 : 1;
}

/** 輸出給人與 AI 閱讀的文字報告。 @param input 報告與是否輸出色碼。 @returns 以換行結尾的文字。 */
export function formatText({ report, color }: { report: CheckReport; color: boolean }): string {
  const paint = (code: string) => (value: string) => (color ? `\u001b[${code}m${value}\u001b[0m` : value);
  const red = paint('31');
  const green = paint('32');
  const yellow = paint('33');
  const dim = paint('2');
  const lines: string[] = [];
  const title = report.conventions ? `${report.conventions.name} ${report.conventions.version}` : '規範設定錯誤';
  lines.push(`studio check：${title}（studio ${report.tool.version}${report.mode === 'changed' ? '，只檢查變動檔案' : ''}）`);

  for (const error of report.configErrors) lines.push(`${red('✗')} 設定  ${error.path}`, `${indent}${error.message}`);
  for (const finding of report.findings) {
    const where = finding.line ? `${finding.path}:${finding.line}` : finding.path;
    if (finding.exception) lines.push(`${dim('•')} 已核准  ${where} ${ruleLabels[finding.rule]}（${finding.exception.reason}／${finding.exception.approvedBy}）`);
    else if (finding.severity === 'warning') lines.push(`${yellow('!')} ${ruleLabels[finding.rule]}（警告）  ${where}`, `${indent}${finding.message}`);
    else lines.push(`${red('✗')} ${ruleLabels[finding.rule]}  ${where}`, `${indent}${finding.message}`);
  }
  for (const stale of report.staleExceptions) lines.push(`${yellow('!')} 過期例外  ${stale.path} ${ruleLabels[stale.rule]}：已無對應問題，請從 exceptions 移除`);
  for (const command of report.commands) {
    if (command.status === 'passed') lines.push(`${green('✓')} ${command.name}  ${command.run}（${(command.durationMs / 1000).toFixed(1)} 秒）`);
    else if (command.status === 'not-found') lines.push(`${red('✗')} ${command.name}  找不到指令 ${command.run.trim().split(/\s+/)[0]}，請確認已安裝對應的開發工具`);
    else if (command.status === 'timeout') lines.push(`${red('✗')} ${command.name}  ${command.run}（超過時間限制，已終止）`);
    else lines.push(`${red('✗')} ${command.name}  ${command.run}（結束碼 ${command.exitCode ?? '無'}）`);
    if (command.status !== 'passed' && command.status !== 'not-found' && command.outputTail) {
      lines.push(...command.outputTail.split('\n').slice(-textTailLines).map(line => indent + line));
    }
  }
  for (const note of report.notes) lines.push(`${dim('•')} ${note}`);

  if (report.configErrors.length) {
    lines.push(`結果：規範設定有 ${report.configErrors.length} 個錯誤，未執行檢查`);
  } else {
    const { summary } = report;
    const failedCommands = report.commands.filter(command => command.status !== 'passed').length;
    const unsupported = summary.unsupportedImports ? `、依賴檢查未支援 ${summary.unsupportedImports} 個` : '';
    const warnings = summary.warnings ? `、${summary.warnings} 項警告` : '';
    lines.push(`結果：${summary.failed + failedCommands} 項未通過、${summary.excepted} 項已核准${warnings}、${report.staleExceptions.length} 個過期例外；檢查 ${summary.files} 個檔案、略過 ${summary.skipped} 個${unsupported}`);
  }
  return lines.join('\n') + '\n';
}

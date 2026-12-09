/** @file studio upgrade 的報告、結束碼與文字輸出；純函式，不讀寫檔案，訊息只含專案相對路徑。 */
import { formatText, type CheckReport } from './report';
import { statusLabels } from './sync-report';
import type { SyncTargetState } from './sync';
import type { Skipped } from './types';
import type { ConfigError } from './validation';

/** 訊息與保留例外的縮排。 */
const indent = '    ';

/** 單一檔案變更。 */
export interface UpgradeFileChange {
  /** 專案相對路徑。 */ path: string;
  /** 新增、更新或刪除。 */ action: 'create' | 'update' | 'remove';
  /** 種類：studio 工具、規範、功能範本、規範鎖定、AI 規則同步目標或藍圖固定檔。 */ kind: 'studio' | 'conventions' | 'recipe' | 'lock' | 'sync' | 'fixed';
  /** 新內容的 hashText；刪除與 lock（含時間戳記，每次不同）為 null。 */ sha256: string | null;
}

/** studio upgrade 的完整報告；--json 直接輸出此物件，欄位語意見設計文件第 1 節。 */
export interface UpgradeReport {
  /** 專案目前的規範名稱與版本；讀不到時為 null。 */ from: { name: string; version: string } | null;
  /** 來源規範名稱與版本；尚未讀到來源時為 null。 */ to: { name: string; version: string } | null;
  /** 專案現有與執行中 studio.mjs 的版本；現有的不是打包檔案或不存在時 from 為 null。 */ studio: { from: string | null; to: string };
  /** 所有檔案變更，依路徑排序；要刪除的範本也列在這裡。 */ files: UpgradeFileChange[];
  /** 規範欄位的處理結果。 */ rules: {
    /** 內容改變的規範欄位，依 replacedFields 的順序，guidelines 在最後。 */ changed: string[];
    /** 開發準則取自來源或保留專案。 */ guidelines: 'source' | 'project';
    /** 專案保留的設定，列出讓負責人在確認前審查。 */ preserved: { exceptions: Array<{ rule: string; path: string; approvedBy: string }>; variables: string[]; ignore: string[] };
    /** 由來源補上的變數鍵。 */ addedVariables: string[];
  };
  /** AI 規則同步目標的狀態，與 sync 報告相同；規範沒有 sync 時為空陣列。 */ sync: SyncTargetState[];
  /** 來源 .studio 內未使用的項目。 */ ignored: Skipped[];
  /** 補充說明，例如新增固定檔的鎖定方式、未套用的來源例外、來源沒有範本時的移除提醒。 */ notes: string[];
  /** 已執行寫入（--yes 且沒有錯誤）；沒有任何變更時也是 true。 */ applied: boolean;
  /** 寫入後的完整檢查（不執行外部指令）；預覽時為 null。 */ check: CheckReport | null;
  /** 拒絕、寫入或寫入後步驟的錯誤；有任何一筆即結束碼 2。 */ errors: ConfigError[];
}

/** 尚未算出變更清單就失敗時的報告。 @param input 錯誤與執行中的工具版本。 @returns 報告。 */
export function emptyUpgradeReport({ errors, toolVersion }: { errors: ConfigError[]; toolVersion: string }): UpgradeReport {
  return {
    from: null, to: null, studio: { from: null, to: toolVersion }, files: [],
    rules: { changed: [], guidelines: 'project', preserved: { exceptions: [], variables: [], ignore: [] }, addedVariables: [] },
    sync: [], ignored: [], notes: [], applied: false, check: null, errors,
  };
}

/** 不是檔案變更的同步項目（補執行權限、設定 core.hooksPath）也算待處理。 @param report 報告。 @returns 狀態為新增或更新、且不在檔案變更清單內的同步項目。 */
export function pendingSyncChanges(report: UpgradeReport): SyncTargetState[] {
  const filePaths = new Set(report.files.map(file => file.path));
  return report.sync.filter(item => (item.status === 'create' || item.status === 'update') && !filePaths.has(item.path));
}

/** --check 的結束碼：只看有沒有待升級的變更，不寫入也不執行寫入後檢查。 @param report 預覽報告。 @returns 0 已是最新、1 有待升級的變更、2 錯誤。 */
export function exitCodeOfUpgradeCheck(report: UpgradeReport): 0 | 1 | 2 {
  if (report.errors.length) return 2;
  return report.files.length > 0 || pendingSyncChanges(report).length > 0 ? 1 : 0;
}

/** 決定結束碼。 @param report 報告。 @returns 0 成功、1 已寫入但檢查有未通過項目、2 錯誤。 */
export function exitCodeOfUpgrade(report: UpgradeReport): 0 | 1 | 2 {
  if (report.errors.length) return 2;
  if (report.check && !report.check.ok) return 1;
  return 0;
}

/** 種類在文字輸出中的中文名稱。 */
const kindLabels: Record<UpgradeFileChange['kind'], string> = { studio: 'studio 工具', conventions: '規範', recipe: '功能範本', lock: '規範鎖定', sync: 'AI 規則同步', fixed: '藍圖固定檔' };
/** 動作的符號與文字。 */
const actionLabels: Record<UpgradeFileChange['action'], string> = { create: '+ 新增', update: '~ 更新', remove: '- 移除' };

/** 輸出 studio upgrade 的文字報告。 @param input 報告與是否輸出色碼。 @returns 以換行結尾的文字。 */
export function formatUpgradeText({ report, color }: { report: UpgradeReport; color: boolean }): string {
  const paint = (code: string) => (value: string) => (color ? `\u001b[${code}m${value}\u001b[0m` : value);
  const red = paint('31');
  const lines: string[] = [];
  const { from, to } = report;
  lines.push(from && to ? `studio upgrade：${from.name} ${from.version} → ${to.version}（studio ${report.studio.from ?? '未知'} → ${report.studio.to}）` : 'studio upgrade');
  for (const file of report.files) lines.push(`${actionLabels[file.action]}  ${file.path}（${kindLabels[file.kind]}）`);
  /** 提前失敗的報告沒有算過規則，不顯示「沒有變更」以免誤導。 */
  if (!report.errors.length || report.applied || report.files.length) {
    lines.push(report.rules.changed.length ? `規則變更：${report.rules.changed.join('、')}` : '規則欄位沒有變更');
    lines.push(report.rules.guidelines === 'source' ? '開發準則：取自來源' : '開發準則：保留專案設定');
    const { exceptions, variables, ignore } = report.rules.preserved;
    if (exceptions.length || variables.length || ignore.length) {
      lines.push(`保留專案設定：例外 ${exceptions.length} 筆、變數 ${variables.length ? variables.join('、') : '無'}、ignore ${ignore.length} 筆`);
      for (const item of exceptions) lines.push(`${indent}• ${item.rule}  ${item.path}（核准：${item.approvedBy}）`);
    }
    if (report.rules.addedVariables.length) lines.push(`補上變數：${report.rules.addedVariables.join('、')}`);
  }
  const syncChanges = report.sync.filter(item => item.status !== 'unchanged');
  if (syncChanges.length) {
    lines.push('AI 規則同步：');
    for (const item of syncChanges) lines.push(`${indent}${statusLabels[item.status]}  ${item.path}${item.reason ? `：${item.reason}` : ''}`);
  }
  for (const item of report.ignored) lines.push(`忽略來源項目：${item.path}（${item.reason}）`);
  for (const note of report.notes) lines.push(`• ${note}`);
  for (const error of report.errors) lines.push(`${red('✗')} 錯誤  ${error.path}`, `${indent}${error.message}`);
  const syncPending = pendingSyncChanges(report);
  if (report.errors.length && report.applied) lines.push(`結果：檔案已寫入，但有 ${report.errors.length} 個錯誤`);
  else if (report.errors.length) lines.push(`結果：有 ${report.errors.length} 個錯誤，未寫入任何檔案`);
  else if (!report.files.length && !syncPending.length) lines.push(report.applied ? '結果：已是最新，沒有需要寫入的變更' : '結果：已是最新');
  else if (report.applied) lines.push(`結果：已套用 ${report.files.length + syncPending.length} 項變更`);
  else lines.push('結果：尚未寫入；確認清單後加上 --yes 套用');
  if (report.check) lines.push('', formatText({ report: report.check, color }).trimEnd());
  return `${lines.join('\n')}\n`;
}

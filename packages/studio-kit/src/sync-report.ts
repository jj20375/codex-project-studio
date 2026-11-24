/** @file studio sync 的報告、結束碼與文字輸出；純函式，不讀寫檔案。 */
import type { SyncTargetState } from './sync';
import type { ConfigError } from './validation';

/** 訊息縮排。 */
const indent = '    ';

/** studio sync 的完整報告；--json 直接輸出此物件。 */
export interface SyncReport {
  /** 規範是否宣告 sync。 */ enabled: boolean;
  /** 每個已啟用目標的狀態。 */ targets: SyncTargetState[];
  /** 是否已執行寫入（--yes）。 */ applied: boolean;
  /** 未核准、設定、寫入或 git 設定錯誤。 */ errors: ConfigError[];
}

/** 狀態的顯示符號與文字；upgrade 的文字報告共用。 */
export const statusLabels: Record<SyncTargetState['status'], string> = { create: '+ 新增', update: '~ 更新', unchanged: '= 已是最新', manual: '! 手動', skipped: '- 略過' };

/** 決定結束碼。 @param report 報告。 @returns 0 成功、2 錯誤。 */
export function exitCodeOfSync(report: SyncReport): 0 | 2 {
  return report.errors.length ? 2 : 0;
}

/** 輸出 studio sync 的文字報告。 @param input 報告與是否輸出色碼。 @returns 以換行結尾的文字。 */
export function formatSyncText({ report, color }: { report: SyncReport; color: boolean }): string {
  const red = (value: string) => (color ? `\u001b[31m${value}\u001b[0m` : value);
  const lines: string[] = ['studio sync'];
  if (!report.enabled && !report.errors.length) {
    lines.push('規範未設定 sync，未產生任何內容；要啟用請在 .studio/conventions.json 加入 "sync": {} 並由負責人重新 lock');
    return `${lines.join('\n')}\n`;
  }
  for (const item of report.targets) lines.push(`${statusLabels[item.status]}  ${item.path}${item.reason ? `：${item.reason}` : ''}`);
  for (const error of report.errors) lines.push(`${red('✗')} 錯誤  ${error.path}`, `${indent}${error.message}`);
  const pending = report.targets.filter(item => item.status === 'create' || item.status === 'update').length;
  /** 需要手動處理的項目不是「最新」，結果行要提醒，避免使用者以為已完成。 */
  const manual = report.targets.filter(item => item.status === 'manual').length;
  const also = manual ? `，另有 ${manual} 項需要手動處理` : '';
  if (report.errors.length) lines.push(`結果：有 ${report.errors.length} 個錯誤`);
  else if (!pending) lines.push(manual ? `結果：有 ${manual} 項需要手動處理` : '結果：全部已是最新');
  else if (report.applied) lines.push(`結果：已套用 ${pending} 項變更${also}`);
  else lines.push(`結果：尚未寫入${also}；確認清單後加上 --yes 套用`);
  return `${lines.join('\n')}\n`;
}

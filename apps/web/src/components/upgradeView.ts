/** @file 藍圖升級畫面的純邏輯：可升級的版本、檔案分組、能否確認與規則欄位名稱；不連線，實際檢查由 studio 執行。 */
import type { UpgradeFileChange, UpgradeReport, UpgradeResult } from './api';

/** 規範欄位的中文名稱；未列出的欄位顯示原名。 */
export const ruleFieldLabels: Record<string, string> = {
  schemaVersion: '格式版本', name: '規範名稱', version: '版本', description: '說明', layers: '分層', boundaries: '依賴邊界',
  required: '必要項目', naming: '命名', headers: '檔頭', content: '禁止寫法', fixed: '固定檔', commands: '檢查指令',
  adapters: '選配檢查', sync: 'AI 規則同步', guidelines: '開發準則',
};
/** 檔案種類的中文名稱。 */
export const fileKindLabels: Record<UpgradeFileChange['kind'], string> = { studio: 'studio 工具', conventions: '規範', recipe: '功能範本', lock: '規範鎖定', sync: 'AI 規則同步', fixed: '藍圖固定檔' };

/** 比較 X.Y.Z 版本，各段以數字比較（2.10.0 大於 2.9.0）；呼叫端須先確認格式。 @param input 左右兩個版本。 @returns 負數、0 或正數。 */
export function compareVersions({ left, right }: { left: string; right: string }): number {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index];
  return 0;
}

/** 比目前版本新的已發布版本，由新到舊；目前版本與較舊的版本不列出。 @param input 版本清單（尚未載入時為 undefined）與目前版本。 @returns 可升級的版本。 */
export function upgradeTargets({ versions, current }: { versions: Array<{ version: string }> | undefined; current: string }): string[] {
  return (versions ?? []).map(item => item.version).filter(version => compareVersions({ left: version, right: current }) > 0)
    .sort((left, right) => compareVersions({ left: right, right: left }));
}

/** 檔案變更依動作分組，各組保留原順序。 @param files 報告中的檔案變更。 @returns 新增、更新、移除三組。 */
export function groupFileChanges(files: UpgradeFileChange[]): Record<UpgradeFileChange['action'], UpgradeFileChange[]> {
  const groups: Record<UpgradeFileChange['action'], UpgradeFileChange[]> = { create: [], update: [], remove: [] };
  for (const file of files) groups[file.action].push(file);
  return groups;
}

/** 只有已預覽、沒有錯誤且尚未寫入時可以確認升級。 @param result 目前的預覽結果。 @returns 是否可以確認。 */
export function canConfirmUpgrade(result: UpgradeResult | null): boolean {
  return result !== null && !result.report.applied && result.report.errors.length === 0;
}

/** 規則欄位變更的顯示文字，例如「命名、檔頭」；沒有變更時為空字串。 @param changed 有變更的規範欄位。 @returns 顯示文字。 */
export function describeRuleChanges(changed: string[]): string {
  return changed.map(field => ruleFieldLabels[field] ?? field).join('、');
}

/** 需要手動處理的 AI 規則同步項目；沒有原因時原因為空字串。 @param report 升級報告。 @returns 路徑與原因。 */
export function manualSyncTargets(report: UpgradeReport): Array<{ path: string; reason: string }> {
  return report.sync.filter(item => item.status === 'manual').map(item => ({ path: item.path, reason: item.reason ?? '' }));
}

/** 單一專案升級預覽的摘要，供批次預覽的清單使用。 */
export interface PreviewSummary {
  /** 將變更的檔案數（新增、更新、移除合計）。 */ files: number;
  /** 有變更的規則欄位中文名稱，沒有為空字串。 */ rules: string;
  /** 需要手動處理的 AI 規則同步項目數。 */ manual: number;
  /** 預覽回報的錯誤數；大於 0 時不能升級。 */ errors: number;
}

/** 把升級預覽整理成摘要。 @param result 預覽結果。 @returns 摘要。 */
export function summarizePreview(result: UpgradeResult): PreviewSummary {
  const { report } = result;
  return { files: report.files.length, rules: describeRuleChanges(report.rules.changed), manual: manualSyncTargets(report).length, errors: report.errors.length };
}

/** 摘要的顯示文字：有錯誤、已是最新，或將變更的檔案數、規則欄位與需手動處理的項目。 @param summary 預覽摘要。 @returns 一行文字。 */
export function describeSummary(summary: PreviewSummary): string {
  if (summary.errors > 0) return `有 ${summary.errors} 個錯誤，目前無法升級`;
  if (summary.files === 0 && summary.manual === 0) return '已是最新，沒有需要變更的檔案';
  const parts = [`將變更 ${summary.files} 個檔案`];
  if (summary.rules) parts.push(`規則變更：${summary.rules}`);
  if (summary.manual > 0) parts.push(`${summary.manual} 項需手動處理`);
  return parts.join('；');
}

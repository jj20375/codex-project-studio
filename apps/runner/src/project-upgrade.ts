/** @file 在沙盒外以映像內的 studio.mjs 對已建案專案執行 studio upgrade：API 送來的 .studio 規範與功能範本寫進 runner 自己建立的系統暫存資料夾作為來源，執行後一律刪除；專案內容視為不可信，錯誤訊息為固定文字、不含路徑。 */
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { blueprintFileSchema, writeFiles } from './project-builder.js';
import { projectRoot } from './project-studio.js';
import { parseJson, runStudio, SafeError, upgradeSourcePrefix, type RunResult } from './studio-runner.js';

/** 升級報告輸出上限（位元組）；含寫入後的完整檢查報告，須小於 runSafe 的 4 MiB maxBuffer。 */
const maxReportBytes = 3 * 1024 * 1024;
/** 預覽逾時（毫秒）。 */
const previewTimeoutMs = 120_000;
/** 套用逾時（毫秒）：寫入後還要完整檢查。API 的 runner/projectUpgrade 逾時須大於兩者總和。 */
const applyTimeoutMs = 180_000;
/** 升級來源總大小上限（位元組），與建案相同。 */
const maxTotalBytes = 640 * 1024;
/** 預覽過期的訊息。 */
const staleMessage = '升級清單已變更，請重新預覽';

/** 升級來源只接受規範與功能範本；lock、studio.mjs、hooks、.git 與業務檔案都不能進來。API 端有相同規則。 @param path 已通過安全字元檢查的相對路徑。 @returns 是否允許。 */
export function isUpgradeSourcePath(path: string): boolean {
  return path === '.studio/conventions.json' || (path.startsWith('.studio/recipes/') && path.length > '.studio/recipes/'.length);
}

/** runner/projectUpgrade 的輸入。 */
export const upgradeInputSchema = z.object({
  sessionId: z.uuid(),
  files: z.array(blueprintFileSchema).min(1).max(200)
    .refine(files => files.every(file => isUpgradeSourcePath(file.path)), { error: '升級來源只能包含 .studio/conventions.json 與 .studio/recipes/ 底下的檔案' })
    .refine(files => files.some(file => file.path === '.studio/conventions.json'), { error: '升級來源缺少 .studio/conventions.json' })
    .refine(files => new Set(files.map(file => file.path.toLowerCase())).size === files.length, { error: '檔案路徑重複' })
    .refine(files => files.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0) <= maxTotalBytes, { error: '升級來源內容過大' }),
  digest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();

/** studio upgrade --json 的報告；只列出 runner 驗證或計算指紋用到的欄位，其餘原樣轉交。 */
export interface UpgradeReport {
  /** 專案目前的規範。 */ from: unknown;
  /** 來源規範。 */ to: unknown;
  /** 檔案變更（含新內容雜湊）。 */ files: unknown[];
  /** 規則欄位變更與保留設定。 */ rules: unknown;
  /** AI 規則同步目標狀態。 */ sync: unknown[];
  /** 是否已寫入。 */ applied: boolean;
  /** 拒絕或寫入錯誤。 */ errors: unknown[];
  /** 其他欄位（studio、ignored、notes、check）原樣轉交。 */ [key: string]: unknown;
}

/** 變更清單指紋：files 含每個新內容的雜湊（lock 除外），規則與 sync 狀態也在內，任何內容差異都會改變指紋。 @param report 預覽報告。 @returns sha256 十六進位。 */
export function digestOfUpgrade(report: UpgradeReport): string {
  const { from, to, files, rules, sync } = report;
  return createHash('sha256').update(JSON.stringify({ from, to, files, rules, sync })).digest('hex');
}

/** 解析 upgrade --json：結束碼 0／1／2、輸出在上限內、形狀正確才接受；解析前把暫存來源與專案的絕對路徑換成佔位文字。 @param input 執行結果與要遮蔽的路徑。 @returns 報告或 null。 */
function parseUpgradeReport({ result, hide }: { result: RunResult; hide: Array<[string, string]> }): UpgradeReport | null {
  if (![0, 1, 2].includes(result.code) || Buffer.byteLength(result.stdout) > maxReportBytes) return null;
  let text = result.stdout;
  for (const [path, label] of hide) text = text.replaceAll(JSON.stringify(path).slice(1, -1), label);
  const report = parseJson<UpgradeReport>(text);
  return report && !Array.isArray(report) && Array.isArray(report.files) && Array.isArray(report.errors) && Array.isArray(report.sync) && typeof report.applied === 'boolean' ? report : null;
}

/** 預覽或套用升級：沒有 digest 只預覽並回傳指紋；有 digest 時必須與重新預覽的指紋相同，預覽有錯誤時不寫入，否則以 --yes 寫入。暫存來源在所有路徑都會刪除。 @param input 工作區與未驗證的輸入。 @returns 報告與指紋。 */
export async function runUpgrade({ workspace, value }: { workspace: string; value: unknown }): Promise<{ report: UpgradeReport; digest: string }> {
  const { sessionId, files, digest } = upgradeInputSchema.parse(value);
  const root = await projectRoot({ workspace, sessionId });
  const source = await mkdtemp(join(await realpath(tmpdir()), upgradeSourcePrefix));
  try {
    try { await writeFiles({ dir: source, files }); }
    catch { throw new SafeError('無法準備升級來源'); }
    const hide: Array<[string, string]> = [[source, '<來源>'], [root, '<專案>']];
    const args = ['upgrade', '--from', source, '--json'];
    const preview = parseUpgradeReport({ result: await runStudio({ root, args, timeoutMs: previewTimeoutMs }), hide });
    if (!preview) throw new SafeError('無法產生升級預覽');
    const current = digestOfUpgrade(preview);
    if (digest === undefined) return { report: preview, digest: current };
    if (digest !== current) throw new SafeError(staleMessage, 'stale-digest');
    // 真正的寫入防線：重新預覽有錯誤（未核准、來源不合法、版本閘門）時一律不寫入，只回報預覽
    if (preview.errors.length) return { report: preview, digest: current };
    const result = await runStudio({ root, args: [...args, '--yes'], timeoutMs: applyTimeoutMs });
    const applied = parseUpgradeReport({ result, hide });
    if (!applied) throw new SafeError(result.code === -1 ? '無法套用升級：逾時或無法執行，請執行驗收確認專案狀態' : '無法套用升級，請執行驗收確認專案狀態');
    return { report: applied, digest: current };
  } finally { await rm(source, { recursive: true, force: true }); }
}

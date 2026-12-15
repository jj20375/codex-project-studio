/** @file 在沙盒外以映像內的 studio.mjs 對已建案專案執行 studio upgrade：API 送來的 .studio 規範、功能範本與藍圖固定檔寫進 runner 自己建立的系統暫存資料夾作為來源，執行後一律刪除；專案內容視為不可信，錯誤訊息為固定文字、不含路徑。 */
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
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
const maxTotalBytes = 4 * 1024 * 1024;
/** 預覽過期的訊息。 */
const staleMessage = '升級清單已變更，請重新預覽';
/** 套用前發現暫存來源已被改動的訊息：尚未寫入任何檔案。 */
const sourceChangedMessage = '升級來源在預覽後被改動，已停止且未寫入；請重新預覽';
/** 寫入後的報告與預覽指紋不一致的訊息：已寫入，需人工確認。 */
const appliedMismatchMessage = '升級結果與預覽不一致，請執行架構驗收確認專案狀態';

/** 升級來源的治理檔：規範與功能範本；lock、studio.mjs、hooks、.git 都不能進來。API 端有相同規則。 @param path 已通過安全字元檢查的相對路徑。 @returns 是否允許。 */
export function isUpgradeSourcePath(path: string): boolean {
  if (path.split('/').some(segment => segment.toLowerCase().startsWith('.git'))) return false;
  return path === '.studio/conventions.json' || (path.startsWith('.studio/recipes/') && path.length > '.studio/recipes/'.length);
}

/** sync 管理、不可當作固定檔帶入的檔案（小寫）。 */
const syncManagedFiles: readonly string[] = ['agents.md', 'claude.md', '.claude/settings.json'];

/** 升級來源中的藍圖固定檔：必須列在來源規範的 fixed，不在 .studio/ 底下、不是 sync 管理的檔案、沒有 .git 開頭的路徑段（皆不分大小寫）；與 studio 的 isFixedSourcePath 相同，API 端也有相同規則。 @param input 路徑與來源規範的 fixed。 @returns 是否允許。 */
export function isFixedUpgradePath({ path, fixed }: { path: string; fixed: readonly string[] }): boolean {
  const lower = path.toLowerCase();
  return fixed.includes(path) && !lower.startsWith('.studio/') && !syncManagedFiles.includes(lower)
    && !path.split('/').some(segment => segment.toLowerCase().startsWith('.git'));
}

/** 從升級來源的規範取出 fixed；沒有規範或格式不對時回傳空陣列（之後由 studio 回報規範錯誤）。 @param files 升級來源檔案。 @returns fixed 路徑清單。 */
function declaredFixed(files: ReadonlyArray<{ path: string; text: string }>): string[] {
  try {
    const value: unknown = JSON.parse((files.find(file => file.path === '.studio/conventions.json')?.text ?? '').replace(/^\uFEFF/, ''));
    const fixed = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as { fixed?: unknown }).fixed : undefined;
    return Array.isArray(fixed) ? fixed.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}

/** 逐位元組的 sha256；不做換行正規化。 @param text 文字。 @returns 十六進位。 */
function exactHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 升級來源內容的雜湊，與 studio 的 sourceDigest 算法相同（規範原文在前，其後是全部範本與固定檔，依路徑排序，每筆「路徑、NUL、內容 sha256、換行」）；傳給 `--expect-source`，讓 studio 在讀進記憶體後核對，預覽與套用之間來源被改動就拒絕。 @param files 已驗證的升級來源檔案。 @returns 十六進位。 */
export function expectedSourceDigest(files: ReadonlyArray<{ path: string; text: string }>): string {
  const conventions = files.find(file => file.path === '.studio/conventions.json');
  const others = files.filter(file => file.path !== '.studio/conventions.json').sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return exactHash([conventions, ...others].map(file => `${file!.path}\0${exactHash(file!.text)}\n`).join(''));
}

/** runner/projectUpgrade 的輸入。 */
export const upgradeInputSchema = z.object({
  sessionId: z.uuid(),
  files: z.array(blueprintFileSchema).min(1).max(600)
    .refine(files => files.every(file => isUpgradeSourcePath(file.path) || isFixedUpgradePath({ path: file.path, fixed: declaredFixed(files) })), { error: '升級來源只能包含 .studio/conventions.json、.studio/recipes/ 底下的檔案與規範宣告的固定檔' })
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

/** 暫存來源與當初寫入的內容逐位元組相同：只含一般檔案（不接受符號連結與其他型別）、沒有多出或缺少的檔案、內容與大小一致。系統暫存資料夾與沙盒內的程序同一使用者，預覽與套用之間有空窗，所以套用前必須重新核對，讀取失敗一律視為不同。 @param input 暫存來源資料夾與當初寫入的檔案。 @returns 是否完全相同。 */
export async function sourceUnchanged({ dir, files }: { dir: string; files: Array<{ path: string; text: string }> }): Promise<boolean> {
  const expected = new Map(files.map(file => [file.path, file.text]));
  const seen = new Set<string>();
  /** 遞迴比對資料夾；遇到任何差異立即回傳 false。 */
  const visit = async (relative: string): Promise<boolean> => {
    for (const entry of await readdir(join(dir, relative), { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!(await visit(path))) return false;
        continue;
      }
      const text = expected.get(path);
      if (!entry.isFile() || text === undefined) return false;
      const info = await lstat(join(dir, path));
      if (!info.isFile() || info.size !== Buffer.byteLength(text) || await readFile(join(dir, path), 'utf8') !== text) return false;
      seen.add(path);
    }
    return true;
  };
  try { return await visit('') && seen.size === expected.size; }
  catch { return false; }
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
    const args = ['upgrade', '--from', source, '--expect-source', expectedSourceDigest(files), '--json'];
    const preview = parseUpgradeReport({ result: await runStudio({ root, args, timeoutMs: previewTimeoutMs }), hide });
    if (!preview) throw new SafeError('無法產生升級預覽');
    const current = digestOfUpgrade(preview);
    if (digest === undefined) return { report: preview, digest: current };
    if (digest !== current) throw new SafeError(staleMessage, 'stale-digest');
    // 真正的寫入防線：重新預覽有錯誤（未核准、來源不合法、版本閘門）時一律不寫入，只回報預覽
    if (preview.errors.length) return { report: preview, digest: current };
    // 預覽與套用是兩次獨立的 studio 執行，中間來源資料夾可能被同一使用者的其他程序改動：套用前重新核對，寫入後再核對報告指紋
    if (!await sourceUnchanged({ dir: source, files })) throw new SafeError(sourceChangedMessage);
    const result = await runStudio({ root, args: [...args, '--yes'], timeoutMs: applyTimeoutMs });
    const applied = parseUpgradeReport({ result, hide });
    if (!applied) throw new SafeError(result.code === -1 ? '無法套用升級：逾時或無法執行，請執行驗收確認專案狀態' : '無法套用升級，請執行驗收確認專案狀態');
    // 已寫入但報告與預覽不一致：不能丟掉結果，否則呼叫端不知道專案已被改動；以錯誤附在報告上回傳，由 API 照常更新藍圖紀錄
    if (applied.applied && digestOfUpgrade(applied) !== current) return { report: { ...applied, errors: [...applied.errors, { path: '(升級)', message: appliedMismatchMessage }] }, digest: current };
    return { report: applied, digest: current };
  } finally { await rm(source, { recursive: true, force: true }); }
}

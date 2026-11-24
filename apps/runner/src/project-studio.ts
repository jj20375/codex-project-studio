/** @file 在沙盒外對已建案的專案執行 studio 驗收、列出功能範本與產生功能骨架；專案資料夾視為不可信，只經由 runStudio 執行映像內的 studio.mjs，參數在此再次白名單驗證，錯誤訊息一律為固定文字、不含路徑。 */
import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseJson, runStudio, SafeError, type RunResult } from './studio-runner.js';
import type { RecipeEntry } from './project-builder.js';

/** 驗收輸出上限（位元組），超過視為失敗，避免異常輸出撐爆記憶體或回應。 */
const maxCheckBytes = 1024 * 1024;
/** 套用功能骨架的逾時（毫秒）：寫入後還要做規範檢查。 */
const applyTimeoutMs = 120_000;
/** session 識別碼格式（與 API 一致）。 */
const sessionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 範本代號與功能名稱格式：kebab-case。 */
const namePattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
/** 範本參數代號格式：camelCase。 */
const paramKeyPattern = /^[a-z][A-Za-z0-9]*$/;

/** 專案操作共用的定位輸入。 */
interface ProjectInput {
  /** 工作區根目錄。 */
  workspace: string;
  /** 聊天 session 識別碼。 */
  sessionId: string;
}

/** studio new --json 的報告；只列出 runner 使用或轉交的欄位。 */
export interface NewReport {
  /** 使用的範本；範本尚未載入就失敗時為 null。 */
  recipe: { id: string; name: string } | null;
  /** 功能名稱。 */
  name: string;
  /** 套用預設值後的參數。 */
  params: Record<string, unknown>;
  /** 會新增的檔案。 */
  create: string[];
  /** 會插入的程式碼。 */
  modify: Array<{ path: string; marker: string; text: string }>;
  /** 內容已存在而略過的插入。 */
  skipped: Array<{ path: string; marker: string; reason: string }>;
  /** 需要手動處理的插入。 */
  manual: Array<{ path: string; marker: string; text: string; reason: string }>;
  /** 已存在、不會覆蓋的檔案。 */
  conflicts: string[];
  /** 是否已寫入。 */
  applied: boolean;
  /** 寫入後的規範檢查；未寫入時為 null。 */
  check: { ok: boolean } | null;
  /** 後續提示。 */
  next: string[];
  /** 範本、參數或寫入錯誤。 */
  errors: Array<{ path: string; message: string }>;
}

/** 取得已建案專案的根目錄：workspace/<sessionId>/project；工作區、session 資料夾與專案資料夾都必須是真實資料夾（realpath 相同且非連結）。 @param input 工作區與 session 識別碼。 @returns 專案根目錄。 */
export async function projectRoot({ workspace, sessionId }: ProjectInput): Promise<string> {
  const invalid = new SafeError('找不到有效的專案工作區');
  if (!sessionPattern.test(sessionId)) throw invalid;
  try {
    const base = await realpath(workspace);
    const session = resolve(base, sessionId);
    const project = resolve(session, 'project');
    if (await realpath(session) !== session || await realpath(project) !== project || !(await lstat(project)).isDirectory()) throw invalid;
    return project;
  } catch { throw invalid; }
}

/** 驗收：check --json --no-commands。結束碼 0、1、2 且輸出為 JSON 物件時回傳報告。 @param input 工作區與 session 識別碼。 @returns 檢查報告。 */
export async function checkProject({ workspace, sessionId }: ProjectInput): Promise<object> {
  const root = await projectRoot({ workspace, sessionId });
  const result = await runStudio({ root, args: ['check', '--json', '--no-commands'] });
  const report = [0, 1, 2].includes(result.code) && Buffer.byteLength(result.stdout) <= maxCheckBytes ? parseJson<object>(result.stdout) : null;
  if (!report) throw new SafeError('無法完成架構驗收，請確認專案存在且檔案在檢查上限內');
  return report;
}

/** 列出專案 recipes：new --list --json；範本有錯誤時 studio 結束碼為 2，仍回報 errors 讓呼叫端顯示。 @param input 工作區與 session 識別碼。 @returns 範本與錯誤。 */
export async function listRecipes({ workspace, sessionId }: ProjectInput): Promise<{ recipes: RecipeEntry[]; errors: unknown[] }> {
  const root = await projectRoot({ workspace, sessionId });
  const result = await runStudio({ root, args: ['new', '--list', '--json'] });
  const list = [0, 2].includes(result.code) ? parseJson<{ recipes?: unknown; errors?: unknown }>(result.stdout) : null;
  if (!list || !Array.isArray(list.recipes) || !Array.isArray(list.errors)) throw new SafeError('無法列出功能範本，請確認專案存在且範本完整');
  return { recipes: list.recipes as RecipeEntry[], errors: list.errors };
}

/** camelCase 轉旗標用的 kebab-case（與 studio 的 kebabFromCamel 相同）。 @param value camelCase 字串。 @returns kebab-case。 */
function kebabFromCamel(value: string): string {
  return value.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
}

/** 依範本宣告驗證參數並組成命令列旗標；只接受宣告過的參數，字串與列舉值不可以 - 開頭（會被當成旗標，例如 --yes）。 @param input 範本與呼叫端提供的參數。 @returns 旗標陣列。 */
function buildFlags({ recipe, params }: { recipe: RecipeEntry; params: Record<string, string | boolean> }): string[] {
  const flags: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    const declared = Object.hasOwn(recipe.params, key) && paramKeyPattern.test(key) ? recipe.params[key] as { type?: unknown; values?: unknown } : undefined;
    if (!declared) throw new SafeError(`不支援的參數：${key}`);
    const flag = `--${kebabFromCamel(key)}`;
    if (declared.type === 'boolean') {
      if (typeof value !== 'boolean') throw new SafeError(`參數 ${key} 必須是是非值`);
      flags.push(value ? flag : `--no-${kebabFromCamel(key)}`);
    } else if (declared.type === 'string' || declared.type === 'enum') {
      if (typeof value !== 'string' || value.length === 0 || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value) || value.startsWith('-')) {
        throw new SafeError(`參數 ${key} 的值不符合規定（1–200 字、不含控制字元、不可以 - 開頭）`);
      }
      if (declared.type === 'enum' && !(Array.isArray(declared.values) && declared.values.includes(value))) throw new SafeError(`參數 ${key} 的值不在可選範圍內`);
      flags.push(flag, value);
    } else throw new SafeError(`不支援的參數：${key}`);
  }
  return flags;
}

/** 解析 new --json 的輸出；結束碼不在 allowed 內或不是 JSON 物件時回傳 null。 @param input 執行結果與可接受的結束碼。 @returns 報告或 null。 */
function parseNewReport({ result, allowed }: { result: RunResult; allowed: number[] }): NewReport | null {
  if (!allowed.includes(result.code)) return null;
  const report = parseJson<NewReport>(result.stdout);
  return report && Array.isArray(report.create) && Array.isArray(report.conflicts) && Array.isArray(report.errors) ? report : null;
}

/** 變更清單指紋：讓使用者確認的清單與實際寫入的清單一致。 @param report 預覽報告。 @returns sha256 十六進位字串。 */
function digestOf(report: NewReport): string {
  const { create, modify, skipped, manual, conflicts } = report;
  return createHash('sha256').update(JSON.stringify({ create, modify, skipped, manual, conflicts })).digest('hex');
}

/** 預覽或套用功能骨架：沒有 digest 只預覽並回傳指紋；有 digest 時指紋必須與重新預覽的結果相同才以 --yes 寫入，有錯誤或衝突時不寫入。 @param input 定位資訊、範本、功能名稱、參數與（套用時的）預覽指紋。 @returns 報告與指紋。 */
export async function runNew({ workspace, sessionId, recipe, name, params, digest }: ProjectInput & {
  /** 範本代號。 */ recipe: string;
  /** 功能名稱（kebab-case）。 */ name: string;
  /** 範本參數；只接受範本宣告過的項目。 */ params: Record<string, string | boolean>;
  /** 使用者確認過的預覽指紋；省略代表只預覽。 */ digest?: string;
}): Promise<{ report: NewReport; digest: string }> {
  if (!namePattern.test(recipe)) throw new SafeError('範本代號格式不正確');
  if (!namePattern.test(name) || name.length > 64) throw new SafeError('功能名稱格式不正確，須為 kebab-case');
  const entry = (await listRecipes({ workspace, sessionId })).recipes.find(item => item.id === recipe);
  if (!entry) throw new SafeError('找不到此功能範本');
  const args = ['new', recipe, name, ...buildFlags({ recipe: entry, params }), '--json'];
  const root = await projectRoot({ workspace, sessionId });
  // studio new 在報告含 errors（參數不符 pattern、缺必填值、範本或插入錯誤）時結束碼為 2，仍須把報告交給使用者看；
  // 報告文字由映像內的 studio.mjs 依範本與參數產生，不轉發原始 stderr，解析不到 JSON 才用固定訊息
  const preview = parseNewReport({ result: await runStudio({ root, args }), allowed: [0, 1, 2] });
  if (!preview) throw new SafeError('無法產生功能預覽');
  const current = digestOf(preview);
  if (digest === undefined) return { report: preview, digest: current };
  if (digest !== current) throw new SafeError('功能清單已變更，請重新預覽', 'stale-digest');
  // 真正的寫入防線：重新預覽仍有錯誤或衝突時一律不寫入，只回報預覽（applied 為 false）
  if (preview.errors.length || preview.conflicts.length) return { report: preview, digest: current };
  const result = await runStudio({ root, args: [...args, '--yes'], timeoutMs: applyTimeoutMs });
  const applied = parseNewReport({ result, allowed: [0, 1, 2] });
  if (!applied) throw new SafeError(result.code === -1 ? '無法套用功能骨架：逾時或無法執行，請執行驗收確認專案狀態' : '無法套用功能骨架，請執行驗收確認專案狀態');
  return { report: applied, digest: current };
}

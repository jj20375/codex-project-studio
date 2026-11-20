/** @file studio new 的報告組成、結束碼與文字輸出；純函式，不讀寫檔案。 */
import { kebabFromCamel } from './names';
import type { RecipePlan } from './recipes';
import { formatText, type CheckReport } from './report';
import type { ParamValues } from './template';
import type { ConfigError, Recipe, RecipeParam } from './validation';

/** 訊息與內容的縮排。 */
const indent = '    ';

/** studio new 的完整報告；--json 直接輸出此物件。 */
export interface NewReport {
  /** 使用的範本；範本尚未載入就失敗時為 null。 */ recipe: { id: string; name: string } | null;
  /** 功能名稱。 */ name: string;
  /** 套用預設值後的參數。 */ params: ParamValues;
  /** 新增的檔案。 */ create: string[];
  /** 插入的程式碼。 */ modify: Array<{ path: string; marker: string; text: string }>;
  /** 內容已存在而略過的插入。 */ skipped: Array<{ path: string; marker: string; reason: string }>;
  /** 需要手動處理的插入。 */ manual: Array<{ path: string; marker: string; text: string; reason: string }>;
  /** 已存在、不會覆蓋的檔案。 */ conflicts: string[];
  /** 是否已寫入。 */ applied: boolean;
  /** 寫入後的規範檢查；未寫入時為 null。 */ check: CheckReport | null;
  /** 後續提示。 */ next: string[];
  /** 規範、範本、參數或寫入錯誤。 */ errors: ConfigError[];
}

/** 範本參數的一行說明，new --list 與 AGENTS.md 共用。 @param input 參數代號與定義。 @returns 例如「--with-tests / --no-with-tests（預設 true）產生測試」。 */
export function describeParam({ key, param }: { key: string; param: RecipeParam }): string {
  const flag = `--${kebabFromCamel(key)}`;
  const usage = param.type === 'boolean' ? `${flag} / --no-${kebabFromCamel(key)}` : param.type === 'enum' ? `${flag} ${param.values.join('|')}` : `${flag} <值>`;
  const fallback = param.type === 'string' && param.default === undefined ? '必填' : `預設 ${String(param.default)}`;
  return `${usage}（${fallback}）${param.description}`;
}

/** new --list 的一筆範本。 */
export interface RecipeListEntry {
  /** 範本代號。 */ id: string;
  /** 顯示名稱。 */ name: string;
  /** 說明。 */ description: string;
  /** 參數定義。 */ params: Recipe['params'];
}

/** 由變更清單組成尚未寫入的報告。 @param input 範本、名稱、參數與變更清單。 @returns 報告。 */
export function newReportFromPlan({ recipe, name, params, plan }: { recipe: Recipe; name: string; params: ParamValues; plan: RecipePlan }): NewReport {
  return {
    recipe: { id: recipe.id, name: recipe.name }, name, params,
    create: plan.create.map(file => file.path), modify: plan.inserts, skipped: plan.skipped, manual: plan.manual,
    conflicts: plan.conflicts, applied: false, check: null, next: plan.next, errors: [],
  };
}

/** 尚未產生變更清單就失敗時的報告。 @param errors 錯誤。 @returns 報告。 */
export function emptyNewReport(errors: ConfigError[]): NewReport {
  return { recipe: null, name: '', params: {}, create: [], modify: [], skipped: [], manual: [], conflicts: [], applied: false, check: null, next: [], errors };
}

/** 決定結束碼。 @param input 報告與是否要求寫入。 @returns 0 成功、1 衝突或檢查失敗、2 錯誤。 */
export function exitCodeOfNew({ report, yes }: { report: NewReport; yes: boolean }): 0 | 1 | 2 {
  if (report.errors.length) return 2;
  if (yes && report.conflicts.length) return 1;
  if (report.check && !report.check.ok) return 1;
  return 0;
}

/** 輸出 studio new 的文字報告。 @param input 報告與是否輸出色碼。 @returns 以換行結尾的文字。 */
export function formatNewText({ report, color }: { report: NewReport; color: boolean }): string {
  const paint = (code: string) => (value: string) => (color ? `\u001b[${code}m${value}\u001b[0m` : value);
  const red = paint('31');
  const green = paint('32');
  const yellow = paint('33');
  const dim = paint('2');
  const lines: string[] = [];
  if (report.recipe) {
    lines.push(`studio new：${report.recipe.id}（${report.recipe.name}）${report.name}`);
    const params = Object.entries(report.params).map(([key, value]) => `${key}=${String(value)}`);
    if (params.length) lines.push(`參數：${params.join('、')}`);
  }
  for (const path of report.create) lines.push(`${green('+')} 新增  ${path}`);
  for (const item of report.modify) lines.push(`${green('~')} 修改  ${item.path}（${item.marker}）`);
  for (const item of report.skipped) lines.push(`${dim('=')} 略過  ${item.path}（${item.marker}）：${item.reason}`);
  for (const item of report.manual) lines.push(`${yellow('!')} 手動  ${item.path}（${item.marker}）：${item.reason}`, `${indent}請加入：`, ...item.text.split(/\r?\n/).map(line => indent + indent + line));
  for (const path of report.conflicts) lines.push(`${red('✗')} 衝突  ${path}：檔案已存在`);
  for (const error of report.errors) lines.push(`${red('✗')} 錯誤  ${error.path}`, `${indent}${error.message}`);
  /** 已寫入後才出現的錯誤（檢查例外、部分還原失敗）不能說成未寫入；未寫入時由錯誤訊息自己說明是否已還原。 */
  if (report.applied && report.errors.length) lines.push(`結果：檔案已寫入，但有 ${report.errors.length} 個錯誤`);
  else if (report.errors.length) lines.push(`結果：有 ${report.errors.length} 個錯誤`);
  else if (report.applied) lines.push(`結果：已新增 ${report.create.length} 個檔案、插入 ${report.modify.length} 處`);
  else if (report.conflicts.length) lines.push(`結果：有 ${report.conflicts.length} 個檔案已存在，不會寫入任何檔案`);
  else lines.push('結果：尚未寫入；確認清單後加上 --yes 套用');
  if (report.check) lines.push('', formatText({ report: report.check, color }).trimEnd());
  if (report.next.length) lines.push('後續：', ...report.next.map(note => `${indent}- ${note}`));
  return `${lines.join('\n')}\n`;
}

/** 輸出 new --list 的範本清單。 @param input 範本與載入錯誤。 @returns 以換行結尾的文字。 */
export function formatRecipeList({ entries, errors }: { entries: RecipeListEntry[]; errors: ConfigError[] }): string {
  const lines: string[] = [];
  if (!entries.length && !errors.length) lines.push('此專案沒有範本');
  for (const entry of entries) {
    lines.push(`${entry.id}  ${entry.name}：${entry.description}`);
    for (const [key, param] of Object.entries(entry.params)) lines.push(`${indent}${describeParam({ key, param })}`);
  }
  for (const error of errors) lines.push(`✗ 範本設定錯誤  ${error.path}`, `${indent}${error.message}`);
  return `${lines.join('\n')}\n`;
}

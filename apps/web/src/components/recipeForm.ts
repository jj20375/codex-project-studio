/** @file 功能範本表單的純邏輯：依參數宣告組成欄位、判斷必填並整理送出內容；不連線，真正的驗證仍由 studio 執行。 */
import type { CheckReport, RecipeEntry, RecipeParam, RuleId } from './api';

/** 表單欄位目前的值，鍵為範本參數名稱。 */
export type FieldValues = Record<string, string | boolean>;

/** 功能代號的格式，與 studio 的功能名稱規則一致。 */
const featureNamePattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** 判斷功能代號是否可送出預覽。 @param value 使用者輸入的功能代號。 @returns 格式正確為 true。 */
export function isFeatureNameValid(value: string): boolean { return featureNamePattern.test(value); }

/** 字串預設值含 {{…}} 佔位符時，實際值要由 studio 依功能名稱算出，畫面不能預填。 @param param 參數宣告。 @returns 是佔位符預設為 true。 */
export function hasPlaceholderDefault(param: RecipeParam): boolean {
  return param.type === 'string' && typeof param.default === 'string' && param.default.includes('{{');
}

/** 依參數宣告產生欄位初始值：佔位符預設留空，其餘取 default。 @param params 範本的參數宣告。 @returns 欄位初始值。 */
export function initialFields(params: Record<string, RecipeParam>): FieldValues {
  const fields: FieldValues = {};
  for (const [key, param] of Object.entries(params)) {
    if (param.type === 'boolean') fields[key] = param.default === true;
    else if (param.type === 'enum') fields[key] = typeof param.default === 'string' ? param.default : (param.values?.[0] ?? '');
    else fields[key] = hasPlaceholderDefault(param) || typeof param.default !== 'string' ? '' : param.default;
  }
  return fields;
}

/** 欄位是否屬於這個範本；範本改變或被移除時回到預設，避免沿用上一個範本的輸入。 @param input 目前範本與最近一次編輯。 @returns 要顯示的欄位值。 */
export function currentFields({ recipe, edited }: { recipe: RecipeEntry; edited: { recipeId: string; fields: FieldValues } | null }): FieldValues {
  return edited && edited.recipeId === recipe.id ? edited.fields : initialFields(recipe.params);
}

/** 在範本清單中找出目前選擇；選擇已不存在（範本被移除）時改用第一個。 @param input 範本清單與上次選擇。 @returns 範本，沒有任何範本時為 null。 */
export function resolveRecipe({ recipes, choice }: { recipes: RecipeEntry[] | undefined; choice: string }): RecipeEntry | null {
  return recipes?.find(recipe => recipe.id === choice) ?? recipes?.[0] ?? null;
}

/** 找出尚未填寫的必填欄位：沒有 default 的字串型別，空白視為未填。 @param input 參數宣告與欄位值。 @returns 缺少的參數名稱。 */
export function missingParams({ params, fields }: { params: Record<string, RecipeParam>; fields: FieldValues }): string[] {
  return Object.entries(params)
    .filter(([key, param]) => param.type === 'string' && param.default === undefined && String(fields[key] ?? '').trim() === '')
    .map(([key]) => key);
}

/** 組成送給 API 的 params：布林一律送出，空白的字串不送出（由 studio 套用預設或回報必填）。 @param input 參數宣告與欄位值。 @returns params 物件。 */
export function buildParams({ params, fields }: { params: Record<string, RecipeParam>; fields: FieldValues }): Record<string, string | boolean> {
  const result: Record<string, string | boolean> = {};
  for (const [key, param] of Object.entries(params)) {
    const value = fields[key];
    if (param.type === 'boolean') result[key] = value === true;
    else if (typeof value === 'string' && (param.type === 'enum' || value.trim() !== '')) result[key] = param.type === 'enum' ? value : value.trim();
  }
  return result;
}

/** 統計驗收問題：已核准例外與警告（例如單檔超過行數上限）另計，不算未通過。 @param findings 驗收報告的問題。 @returns 各規則未通過數、各規則警告數與已核准例外數。 */
export function countFindings(findings: CheckReport['findings']): { failed: Partial<Record<RuleId, number>>; warnings: Partial<Record<RuleId, number>>; excepted: number } {
  const failed: Partial<Record<RuleId, number>> = {};
  const warnings: Partial<Record<RuleId, number>> = {};
  let excepted = 0;
  for (const finding of findings) {
    if (finding.exception) excepted += 1;
    else if (finding.severity === 'warning') warnings[finding.rule] = (warnings[finding.rule] ?? 0) + 1;
    else failed[finding.rule] = (failed[finding.rule] ?? 0) + 1;
  }
  return { failed, warnings, excepted };
}

/** 規則因缺少條件而沒有執行時（例如缺少 typescript 套件而略過重複 UI 檢查），studio 會在報告的 skippedRules 列出該規則；這種規則不能顯示成「通過」。 @param input 規則代號與報告的 skippedRules。 @returns 是否被略過。 */
export function ruleSkipped({ rule, skippedRules }: { rule: RuleId; skippedRules: RuleId[] }): boolean {
  return skippedRules.includes(rule);
}

/** 要在檢查結果列出的規則：依畫面順序，排除規範沒有設定的選配規則（例如 Vue 專案的 TSX 重複 UI），避免把沒有執行的規則顯示成「通過」。 @param input 畫面順序的全部規則與報告的 inactiveRules。 @returns 要顯示的規則。 */
export function visibleRules({ rules, inactiveRules }: { rules: readonly RuleId[]; inactiveRules: readonly RuleId[] }): RuleId[] {
  return rules.filter(rule => !inactiveRules.includes(rule));
}

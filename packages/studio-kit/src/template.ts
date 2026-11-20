/** @file 範本佔位符的掃描與替換、when 條件判斷；純函式。只替換 {{name|param|project.代號}}，其他 {{ }} 原樣保留。 */
import { nameCases, type NameCase, type NameVariants } from './names';

/** 一個佔位符。 */
export interface Placeholder {
  /** 佔位符種類。 */ scope: 'name' | 'param' | 'project';
  /** 名稱寫法、參數代號或變數名稱。 */ key: string;
  /** 原文，用於錯誤訊息。 */ text: string;
}
/** 範本參數值；是非參數為 boolean。 */
export type ParamValues = Record<string, string | boolean>;
/** 渲染時可用的全部值。 */
export interface TemplateValues {
  /** 功能名稱的五種寫法。 */ name: NameVariants;
  /** 範本參數值。 */ params: ParamValues;
  /** 專案變數，含 name（規範名稱）。 */ project: Readonly<Record<string, string>>;
}
/** when 條件的解析結果。 */
export type WhenCondition = { kind: 'flag'; param: string; negate: boolean } | { kind: 'equals'; param: string; value: string };

/** 佔位符語法；每次使用都建立新的 RegExp，避免 g 旗標的 lastIndex 狀態外洩。 */
const placeholderSource = '\\{\\{(name|param|project)\\.([A-Za-z][A-Za-z0-9]*)\\}\\}';

/** 找出文字中的佔位符（依出現順序、去除重複）。 @param text 範本文字。 @returns 佔位符清單。 */
export function placeholdersIn(text: string): Placeholder[] {
  const seen = new Set<string>();
  const result: Placeholder[] = [];
  for (const match of text.matchAll(new RegExp(placeholderSource, 'g'))) {
    if (seen.has(match[0])) continue;
    seen.add(match[0]);
    result.push({ scope: match[1] as Placeholder['scope'], key: match[2], text: match[0] });
  }
  return result;
}

/** 替換佔位符；引用未知的值時拋出錯誤（載入範本時應已先驗證）。 @param input 範本文字與值。 @returns 渲染結果。 */
export function renderTemplate({ text, values }: { text: string; values: TemplateValues }): string {
  return text.replace(new RegExp(placeholderSource, 'g'), (whole, scope: string, key: string) => {
    if (scope === 'name' && (nameCases as readonly string[]).includes(key)) return values.name[key as NameCase];
    if (scope === 'param' && Object.hasOwn(values.params, key)) return String(values.params[key]);
    if (scope === 'project' && Object.hasOwn(values.project, key)) return values.project[key];
    throw new Error(`未知的佔位符 ${whole}`);
  });
}

/** 解析 when 條件；格式已由 validation.ts 驗證。 @param expression 條件文字。 @returns 條件。 */
export function parseWhen(expression: string): WhenCondition {
  const equals = expression.indexOf('=');
  if (equals > 0) return { kind: 'equals', param: expression.slice(0, equals), value: expression.slice(equals + 1) };
  return expression.startsWith('!') ? { kind: 'flag', param: expression.slice(1), negate: true } : { kind: 'flag', param: expression, negate: false };
}

/** 判斷條件是否成立；沒有條件視為成立。 @param input 條件與參數值。 @returns 是否成立。 */
export function evaluateWhen({ when, params }: { when: string | undefined; params: ParamValues }): boolean {
  if (when === undefined) return true;
  const condition = parseWhen(when);
  const value = Object.hasOwn(params, condition.param) ? params[condition.param] : undefined;
  return condition.kind === 'equals' ? String(value) === condition.value : (value === true) !== condition.negate;
}

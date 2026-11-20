/** @file 功能名稱的五種寫法與旗標名稱轉換；純函式，只處理字串。 */

/** 範本可取用的名稱寫法。 */
export type NameCase = 'kebab' | 'camel' | 'pascal' | 'snake' | 'constant';
/** 全部名稱寫法，用於驗證 {{name.<寫法>}}。 */
export const nameCases: readonly NameCase[] = ['kebab', 'camel', 'pascal', 'snake', 'constant'];
/** 一個功能名稱的全部寫法。 */
export type NameVariants = Record<NameCase, string>;

/** 功能名稱格式：與規範的 kebab-case 相同，確保檔名與路由一致。 */
const featureNamePattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** 把段落首字轉大寫。 @param part 段落。 @returns 首字大寫的段落。 */
const capitalize = (part: string) => part.charAt(0).toUpperCase() + part.slice(1);

/** 由 kebab-case 功能名稱產生五種寫法；格式不符或超過 64 字回傳 null。 @param name 使用者輸入的功能名稱。 @returns 名稱寫法或 null。 */
export function nameVariants(name: string): NameVariants | null {
  if (name.length > 64 || !featureNamePattern.test(name)) return null;
  const parts = name.split('-');
  return {
    kebab: name,
    camel: parts[0] + parts.slice(1).map(capitalize).join(''),
    pascal: parts.map(capitalize).join(''),
    snake: parts.join('_'),
    constant: parts.join('_').toUpperCase(),
  };
}

/** 把 kebab-case 旗標轉成 camelCase 參數代號（with-tests → withTests）。 @param value 旗標名稱。 @returns 參數代號。 */
export function camelFromKebab(value: string): string {
  return value.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());
}

/** 把 camelCase 參數代號轉成 kebab-case 旗標（withTests → with-tests）。 @param value 參數代號。 @returns 旗標名稱。 */
export function kebabFromCamel(value: string): string {
  return value.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
}

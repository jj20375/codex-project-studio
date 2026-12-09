/** @file 展開專案代號後，依 dotnet format 的規則重新排序 C# 檔案開頭的 using 區塊，讓格式檢查是否通過不取決於專案名稱；純函式，不讀寫檔案。 */

/** 一般 using 行：不含別名與 static；範本檔的 using 可能含尚未展開的 {{name.pascal}} 佔位符，所以允許大括號。 */
const plainUsing = /^using\s+([A-Za-z_{][\w{}]*(?:\.[\w{}]+)*)\s*;\s*(?:\/\/.*)?$/;

/** 命名空間的第一段是否為 System；dotnet_sort_system_directives_first = true 時 System 開頭的排在最前面。 @param tokens 命名空間以句點切開的各段。 @returns 是否為 System 開頭。 */
function isSystem(tokens: readonly string[]): boolean {
  return tokens[0] === 'System';
}

/** 兩段名稱的比較：與 .NET 的 OrdinalIgnoreCase 相同，先轉大寫再逐個 UTF-16 單位比較。 @param input 兩段名稱。 @returns 負數、0 或正數。 */
function compareToken({ left, right }: { left: string; right: string }): number {
  const a = left.toUpperCase();
  const b = right.toUpperCase();
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 兩個命名空間的順序：System 優先，其餘逐段比較，前面各段都相同時較短的在前。 @param input 兩個命名空間。 @returns 負數、0 或正數。 */
function compareNamespaces({ left, right }: { left: string; right: string }): number {
  const a = left.split('.');
  const b = right.split('.');
  if (isSystem(a) !== isSystem(b)) return isSystem(a) ? -1 : 1;
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const order = compareToken({ left: a[index], right: b[index] });
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

/**
 * 重新排序檔案開頭第一段連續的 using：只處理一般的 `using 命名空間;`，遇到別名、static 或其他內容就結束這一段；
 * 在 namespace 或型別宣告之後的 using 不處理；保留原本的換行字元與行尾註解；排序是穩定的，區塊少於兩行或已排序時回傳原文。
 * @param text C# 檔案或範本文字。
 * @returns 排序後的文字。
 */
export function sortUsings(text: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => plainUsing.test(line));
  if (start < 0 || lines.slice(0, start).some(line => /^\s*(?:namespace|(?:public|internal|sealed|static|abstract|partial)\s|class\s|record\s|interface\s|struct\s|enum\s)/.test(line))) return text;
  let end = start;
  while (end < lines.length && plainUsing.test(lines[end])) end += 1;
  if (end - start < 2) return text;
  const sorted = lines.slice(start, end)
    .map(line => ({ line, name: plainUsing.exec(line)![1] }))
    .sort((a, b) => compareNamespaces({ left: a.name, right: b.name }))
    .map(item => item.line);
  return [...lines.slice(0, start), ...sorted, ...lines.slice(end)].join(eol);
}

/** 專案代號佔位符出現在 using 行的檔案才需要排序；其他檔案的順序是作者自己決定的，不動。 @param input 檔案路徑與展開前的文字。 @returns 是否需要在展開後排序。 */
export function needsUsingSort({ path, text }: { path: string; text: string }): boolean {
  return /\.cs(?:\.tpl)?$/.test(path) && /^using\s+\{\{projectName(?:\.pascal)?\}\}/m.test(text);
}

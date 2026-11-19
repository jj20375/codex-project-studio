/** @file 以輕量文字解析擷取 TS/JS、C#、Python 的引用；先遮蔽註解再比對語法，不載入完整語法解析器，也不執行專案程式。 */
import { posix } from 'node:path';

/** 支援依賴檢查的語言。 */
export type ImportLanguage = 'script' | 'csharp' | 'python';

/** 一筆引用。 */
export interface ImportRef {
  /** 原始引用文字：相對路徑、套件名稱或命名空間。 */ specifier: string;
  /** 引用語法開始的行，從 1 起算。 */ line: number;
  /** path 表示要換算成專案路徑比對分層 include；module 表示以名稱比對分層 modules。 */ kind: 'path' | 'module';
}

/** 以 TS/JS 規則解析的副檔名。 */
const scriptExtensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

/** TS/JS 引用語法，第 2 個群組為引用路徑；都以遮蔽註解後的文字比對。 */
const scriptPatterns = [
  /\bimport\s+(?:type\s+)?(?:[\w$*{}\s,]+?\s+from\s+)?(['"])([^'"\n]+)\1/g,
  /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"\n]+)\1/g,
  /\bimport\s*\(\s*(['"])([^'"\n]+)\1\s*[,)]/g,
  /\brequire\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g,
];
/** C# using 指示詞：一般、global、static 與別名；using 宣告（using var x = ...）不符合。 */
const csharpUsing = /^[ \t]*(?:global[ \t]+)?using[ \t]+(?:static[ \t]+)?(?:[A-Za-z_]\w*[ \t]*=[ \t]*)?([A-Za-z_][\w.]*)[ \t]*;/gm;
/** Python import a.b, c as d。 */
const pythonImport = /^[ \t]*import[ \t]+([^\n;]+)/gm;
/** Python from x import y；第 1 群組為相對層級的點，第 2 群組為模組，第 3 群組為括號內（可跨行）的匯入名稱，第 4 群組為不含括號的同一行匯入名稱。 */
const pythonFrom = /^[ \t]*from[ \t]+(\.*)([A-Za-z_][\w.]*)?[ \t]+import[ \t]+(?:\(([^)]*)|([^\n;(]*))/gm;
/** 合法的 Python 識別字或點分模組名稱。 */
const pythonName = /^[A-Za-z_][\w.]*$/;

/** 依副檔名判斷引用語法；回傳 null 表示不支援依賴檢查。 @param path 專案相對路徑。 @returns 語言或 null。 */
export function languageOf(path: string): ImportLanguage | null {
  const extension = posix.extname(path);
  if (scriptExtensions.includes(extension)) return 'script';
  if (extension === '.cs') return 'csharp';
  if (extension === '.py') return 'python';
  return null;
}

/** 找出從 from 開始的行尾位置。 @param input 文字與起點。 @returns 換行字元位置或文字長度。 */
function lineEnd({ text, from }: { text: string; from: number }) {
  const index = text.indexOf('\n', from);
  return index < 0 ? text.length : index;
}

/** 把註解（以及 C#、Python 的字串內容）換成空白，保留換行與字元位置，讓註解或字串中的假引用不被誤判。TS/JS 的字串保留，因為引用路徑本身就是字串。 @param input 原文與語言。 @returns 遮蔽後的文字，長度與原文相同。 */
export function maskSource({ text, language }: { text: string; language: ImportLanguage }): string {
  const output = text.split('');
  const blank = ({ start, end }: { start: number; end: number }) => {
    for (let index = start; index < end; index++) if (output[index] !== '\n' && output[index] !== '\r') output[index] = ' ';
  };
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (language !== 'python' && char === '/' && next === '/') {
      const end = lineEnd({ text, from: index });
      blank({ start: index, end });
      index = end;
    } else if (language !== 'python' && char === '/' && next === '*') {
      const close = text.indexOf('*/', index + 2);
      const end = close < 0 ? text.length : close + 2;
      blank({ start: index, end });
      index = end;
    } else if (language === 'python' && char === '#') {
      const end = lineEnd({ text, from: index });
      blank({ start: index, end });
      index = end;
    } else if (language === 'python' && (text.startsWith('"""', index) || text.startsWith("'''", index))) {
      const quote = text.slice(index, index + 3);
      const close = text.indexOf(quote, index + 3);
      const end = close < 0 ? text.length : close + 3;
      blank({ start: index, end });
      index = end;
    } else if (language === 'csharp' && char === '@' && next === '"') {
      let end = index + 2;
      while (end < text.length) {
        if (text[end] === '"' && text[end + 1] === '"') end += 2;
        else if (text[end] === '"') { end++; break; }
        else end++;
      }
      blank({ start: index, end });
      index = end;
    } else if (char === '"' || char === "'" || (language === 'script' && char === '`')) {
      let end = index + 1;
      while (end < text.length && text[end] !== char) {
        if (text[end] === '\\') end++;
        else if (char !== '`' && text[end] === '\n') break;
        end++;
      }
      end = Math.min(end + 1, text.length);
      if (language !== 'script') blank({ start: index + 1, end: end - 1 });
      index = end;
    } else {
      index++;
    }
  }
  return output.join('');
}

/** 計算字元位置所在的行。 @param input 文字與位置。 @returns 行數，從 1 起算。 */
function lineAt({ text, index }: { text: string; index: number }) {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor++) if (text[cursor] === '\n') line++;
  return line;
}

/** 擷取檔案中的引用；不支援的副檔名回傳 null，讓呼叫端統計未支援檔案數。 @param input 路徑與原文。 @returns 依行數排序的引用。 */
export function extractImports({ path, text }: { path: string; text: string }): ImportRef[] | null {
  const language = languageOf(path);
  if (!language) return null;
  const masked = maskSource({ text, language });
  const refs: ImportRef[] = [];
  const add = ({ specifier, index, kind }: { specifier: string; index: number; kind: ImportRef['kind'] }) => {
    refs.push({ specifier, line: lineAt({ text: masked, index }), kind });
  };
  if (language === 'script') {
    for (const pattern of scriptPatterns) {
      for (const match of masked.matchAll(pattern)) {
        const specifier = match[2];
        add({ specifier, index: match.index, kind: /^\.{1,2}(?:\/|$)/.test(specifier) ? 'path' : 'module' });
      }
    }
  } else if (language === 'csharp') {
    for (const match of masked.matchAll(csharpUsing)) add({ specifier: match[1], index: match.index, kind: 'module' });
  } else {
    for (const match of masked.matchAll(pythonImport)) {
      for (const part of match[1].split(',')) {
        const name = part.trim().split(/\s+/)[0];
        if (pythonName.test(name)) add({ specifier: name, index: match.index, kind: 'module' });
      }
    }
    for (const match of masked.matchAll(pythonFrom)) {
      const [, dots, module = '', grouped, plain] = match;
      const names = grouped ?? plain ?? '';
      if (!dots) add({ specifier: module, index: match.index, kind: 'module' });
      else if (module) add({ specifier: dots + module, index: match.index, kind: 'path' });
      else {
        const imported = names.split(',').map(part => part.trim().split(/\s+/)[0]).filter(name => pythonName.test(name));
        if (!imported.length) add({ specifier: dots, index: match.index, kind: 'path' });
        for (const name of imported) add({ specifier: dots + name, index: match.index, kind: 'path' });
      }
    }
  }
  return refs.sort((left, right) => left.line - right.line || (left.specifier < right.specifier ? -1 : left.specifier > right.specifier ? 1 : 0));
}

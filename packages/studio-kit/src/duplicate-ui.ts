/** @file 選配 tsx-duplicate-ui 檢查：找出重複出現的 JSX 結構並提示抽成元件；分組與回報邏輯也供 vue-duplicate-ui 共用。純函式，TypeScript 模組由呼叫端注入，工具本身不打包 TypeScript。 */
import type * as TS from 'typescript';
import { globMatcher } from './glob';
import type { Finding, TextOf, TypeScriptApi } from './types';
import type { DuplicateUiAdapter } from './validation';

/** 一個要分析的前端原始檔。 */
export interface UiSource {
  /** 專案相對路徑，用於回報位置。 */ path: string;
  /** 檔案原文。 */ text: string;
}
/** 重複結構的一個出現位置。 */
export interface UiOccurrence {
  /** 專案相對路徑。 */ path: string;
  /** 結構起始的原始碼行數，從 1 起算。 */ line: number;
}
/** 一組結構相同、應考慮抽成元件的 UI。 */
export interface UiDuplicate {
  /** 依路徑與行數排序的出現位置，數量不少於門檻。 */ occurrences: UiOccurrence[];
  /** 結構內的 JSX 元素數，越大代表重複的區塊越完整。 */ elements: number;
}

/** 至少含這麼多個 HTML 元素才算一段有意義的結構；已抽成元件的標籤不計入，避免把正常使用元件視為重複。 */
const minIntrinsic = 3;
/** 單一元素的 className 至少有這麼多個 class，才把它視為一組可重用的樣式。 */
const minClassTokens = 4;

/** 一段 JSX 的結構摘要。 */
interface Shape {
  /** 結構指紋：標籤、屬性名稱、靜態 className 與子結構；文字與運算式內容不列入，因此只差資料的區塊會視為相同。 */ key: string;
  /** 結構內的 HTML 元素數。 */ intrinsic: number;
  /** 結構內的所有 JSX 元素數。 */ elements: number;
  /** 結構內是否有帶長 className 的 HTML 元素。 */ styled: boolean;
}
/** 一個可能重複的結構及其位置；TSX 與 Vue 檢查共用。 */
export interface UiCandidate extends UiOccurrence {
  /** 結構指紋，相同代表結構相同。 */ key: string;
  /** 起始字元位置，用來判斷是否包在已回報的結構內。 */ start: number;
  /** 結束字元位置。 */ end: number;
  /** 結構內的元素數。 */ elements: number;
}

/** 達到門檻才算一段值得抽成元件的結構：HTML 元素夠多，或帶有一長串 class。 @param input HTML 元素數與是否帶長 class。 @returns 是否列為候選。 */
export function isUiCandidate({ intrinsic, styled }: { intrinsic: number; styled: boolean }): boolean {
  return intrinsic >= minIntrinsic || styled;
}

/** class 字串是否長到可視為一組可重用的樣式。 @param classes 已拆開的 class。 @returns 是否算帶樣式。 */
export function isStyledClassList(classes: readonly string[]): boolean {
  return classes.length >= minClassTokens;
}

/** 把候選結構依指紋分組，只回報出現次數達門檻的最外層重複；包在已回報結構內的子結構不再重複回報。 @param input 候選結構與門檻次數。 @returns 依區塊大小由大到小排列的重複組。 */
export function groupDuplicates({ candidates, minRepeats }: { candidates: readonly UiCandidate[]; minRepeats: number }): UiDuplicate[] {
  const groups = new Map<string, UiCandidate[]>();
  for (const candidate of candidates) groups.set(candidate.key, [...(groups.get(candidate.key) ?? []), candidate]);
  /** 已回報的範圍；較小的結構若落在其中，代表抽出外層元件時會一併處理。 */
  const covered: UiCandidate[] = [];
  const result: UiDuplicate[] = [];
  const ordered = [...groups.values()].filter(group => group.length >= minRepeats).sort((left, right) => right[0].elements - left[0].elements);
  for (const group of ordered) {
    const open = group.filter(item => !covered.some(range => range.path === item.path && range.start <= item.start && item.end <= range.end));
    if (open.length < minRepeats) continue;
    covered.push(...open);
    const occurrences = open.map(({ path, line }) => ({ path, line })).sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : left.line - right.line));
    result.push({ occurrences, elements: open[0].elements });
  }
  return result;
}

/** 把重複組轉成規範問題，附上其他位置；變動模式只保留至少有一個位置在變動檔案中的重複組。 @param input 重複組、規則代號與變動清單。 @returns 規範問題。 */
export function duplicateFindings({ duplicates, rule, changed }: { duplicates: readonly UiDuplicate[]; rule: 'tsx-duplicate-ui' | 'vue-duplicate-ui'; changed: ReadonlySet<string> | null }): Finding[] {
  return duplicates
    .filter(group => !changed || group.occurrences.some(item => changed.has(item.path)))
    .map(({ occurrences }): Finding => {
      const [first, ...others] = occurrences;
      const listed = others.slice(0, 5).map(item => `${item.path}:${item.line}`).join('、') + (others.length > 5 ? ' 等' : '');
      return { rule, path: first.path, line: first.line, message: `相同的 UI 結構出現 ${occurrences.length} 次（另見 ${listed}），請抽成元件或改用陣列 map 渲染` };
    });
}

/** 找出出現次數達門檻的相同結構；只回報最外層的重複，包在已回報結構內的子結構不再重複回報。 @param input 原始檔、門檻次數與 TypeScript 模組。 @returns 依區塊大小由大到小排列的重複組。 */
export function findDuplicateUi({ sources, minRepeats, typescript: ts }: { sources: readonly UiSource[]; minRepeats: number; typescript: TypeScriptApi }): UiDuplicate[] {
  /** 取得 className 或 class 的靜態字串；動態組合的樣式無法比較，回傳 undefined。 */
  const staticClasses = (attribute: TS.JsxAttribute) => {
    const name = attribute.name.getText();
    if (name !== 'className' && name !== 'class') return undefined;
    const value = attribute.initializer;
    const literal = value && ts.isJsxExpression(value) ? value.expression : value;
    if (!literal || !(ts.isStringLiteral(literal) || ts.isNoSubstitutionTemplateLiteral(literal))) return undefined;
    return literal.text.split(/\s+/).filter(Boolean).sort();
  };

  /** 產生 JSX 節點的結構摘要。 */
  const describe = (node: TS.JsxElement | TS.JsxSelfClosingElement | TS.JsxFragment): Shape => {
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined;
    const tag = opening ? opening.tagName.getText() : '<>';
    /** 小寫開頭且不含點號的是 HTML 元素；元件標籤代表已經抽象過。 */
    const intrinsic = opening ? /^[a-z][\w-]*$/.test(tag) : false;
    let styled = false;
    const attributes = (opening?.attributes.properties ?? []).map(attribute => {
      if (!ts.isJsxAttribute(attribute)) return '...';
      const classes = staticClasses(attribute);
      if (!classes) return attribute.name.getText();
      if (intrinsic && isStyledClassList(classes)) styled = true;
      return `${attribute.name.getText()}="${classes.join(' ')}"`;
    }).sort();
    const children = ts.isJsxSelfClosingElement(node) ? [] : node.children.flatMap((child): Array<string | Shape> => {
      if (ts.isJsxText(child)) return child.containsOnlyTriviaWhiteSpaces ? [] : ['#text'];
      if (ts.isJsxExpression(child)) return child.expression ? ['{}'] : [];
      return [describe(child)];
    });
    const shapes = children.filter((child): child is Shape => typeof child !== 'string');
    return {
      key: `<${tag} ${attributes.join(' ')}>${children.map(child => (typeof child === 'string' ? child : child.key)).join('')}</${tag}>`,
      intrinsic: (intrinsic ? 1 : 0) + shapes.reduce((sum, child) => sum + child.intrinsic, 0),
      elements: (opening ? 1 : 0) + shapes.reduce((sum, child) => sum + child.elements, 0),
      styled: styled || shapes.some(child => child.styled),
    };
  };

  const candidates: UiCandidate[] = [];
  for (const { path, text } of sources) {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: TS.Node) => {
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
        const shape = describe(node);
        if (isUiCandidate(shape)) {
          const start = node.getStart(source);
          candidates.push({ key: shape.key, path, line: source.getLineAndCharacterOfPosition(start).line + 1, start, end: node.getEnd(), elements: shape.elements });
        }
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(source, visit);
  }
  return groupDuplicates({ candidates, minRepeats });
}

/** 依 adapter 設定分析符合的 JSX/TSX 檔案並轉成規範問題；變動模式只回報至少有一個位置在變動檔案中的重複組。 @param input 設定、候選檔案、讀檔函式、TypeScript 模組與變動清單。 @returns 重複 UI 問題。 */
export function checkDuplicateUi({ adapter, files, text, typescript, changed }: {
  adapter: DuplicateUiAdapter; files: readonly string[]; text: TextOf; typescript: TypeScriptApi; changed: ReadonlySet<string> | null;
}): Finding[] {
  const matches = globMatcher(adapter.include);
  const sources = files.filter(path => /\.[jt]sx$/.test(path) && matches(path)).flatMap(path => {
    const source = text(path);
    return source === undefined ? [] : [{ path, text: source }];
  });
  return duplicateFindings({ duplicates: findDuplicateUi({ sources, minRepeats: adapter.minRepeats, typescript }), rule: 'tsx-duplicate-ui', changed });
}

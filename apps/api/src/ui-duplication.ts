/** @file 從 JSX/TSX 原始碼找出重複出現的 UI 結構，提示抽成元件；純函式，只分析語法樹，不讀檔也不執行專案程式。 */
import ts from 'typescript';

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
/** 一個可能重複的結構及其位置。 */
interface Candidate extends UiOccurrence {
  /** 同 Shape.key。 */ key: string;
  /** 起始字元位置，用來判斷是否包在已回報的結構內。 */ start: number;
  /** 結束字元位置。 */ end: number;
  /** 同 Shape.elements。 */ elements: number;
}

/** 取得 className 或 class 的靜態字串；動態組合的樣式無法比較，回傳 undefined。 @param attribute JSX 屬性。 @returns 排序後的 class 清單。 */
function staticClasses(attribute: ts.JsxAttribute) {
  const name = attribute.name.getText();
  if (name !== 'className' && name !== 'class') return undefined;
  const value = attribute.initializer;
  const literal = value && ts.isJsxExpression(value) ? value.expression : value;
  if (!literal || !(ts.isStringLiteral(literal) || ts.isNoSubstitutionTemplateLiteral(literal))) return undefined;
  return literal.text.split(/\s+/).filter(Boolean).sort();
}

/** 產生 JSX 節點的結構摘要。 @param node JSX 元素、自閉合元素或 fragment。 @returns 結構摘要。 */
function describe(node: ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment): Shape {
  const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined;
  const tag = opening ? opening.tagName.getText() : '<>';
  /** 小寫開頭且不含點號的是 HTML 元素；元件標籤代表已經抽象過。 */
  const intrinsic = opening ? /^[a-z][\w-]*$/.test(tag) : false;
  let styled = false;
  const attributes = (opening?.attributes.properties ?? []).map(attribute => {
    if (!ts.isJsxAttribute(attribute)) return '...';
    const classes = staticClasses(attribute);
    if (!classes) return attribute.name.getText();
    if (intrinsic && classes.length >= minClassTokens) styled = true;
    return `${attribute.name.getText()}="${classes.join(' ')}"`;
  }).sort();
  const children = ts.isJsxSelfClosingElement(node) ? [] : node.children.flatMap((child): Array<string | Shape> => {
    if (ts.isJsxText(child)) return child.containsOnlyTriviaWhiteSpaces ? [] : ['#text'];
    if (ts.isJsxExpression(child)) return child.expression ? ['{}'] : [];
    return [describe(child)];
  });
  const shapes = children.filter((child): child is Shape => typeof child !== 'string');
  return {
    key: `<${tag} ${attributes.join(' ')}>${children.map(child => typeof child === 'string' ? child : child.key).join('')}</${tag}>`,
    intrinsic: (intrinsic ? 1 : 0) + shapes.reduce((sum, child) => sum + child.intrinsic, 0),
    elements: (opening ? 1 : 0) + shapes.reduce((sum, child) => sum + child.elements, 0),
    styled: styled || shapes.some(child => child.styled),
  };
}

/** 找出出現次數達門檻的相同結構；只回報最外層的重複，包在已回報結構內的子結構不再重複回報。 @param input 原始檔與門檻次數。 @returns 依區塊大小由大到小排列的重複組。 */
export function findDuplicateUi({ sources, minRepeats }: { sources: UiSource[]; minRepeats: number }): UiDuplicate[] {
  /** 依結構指紋分組的候選位置。 */
  const groups = new Map<string, Candidate[]>();
  for (const { path, text } of sources) {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
        const shape = describe(node);
        if (shape.intrinsic >= minIntrinsic || shape.styled) {
          const start = node.getStart(source);
          const candidate = { key: shape.key, path, line: source.getLineAndCharacterOfPosition(start).line + 1, start, end: node.getEnd(), elements: shape.elements };
          groups.set(shape.key, [...groups.get(shape.key) ?? [], candidate]);
        }
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(source, visit);
  }
  /** 已回報的範圍；較小的結構若落在其中，代表抽出外層元件時會一併處理。 */
  const covered: Candidate[] = [];
  const result: UiDuplicate[] = [];
  const ordered = [...groups.values()].filter(group => group.length >= minRepeats).sort((left, right) => right[0].elements - left[0].elements);
  for (const group of ordered) {
    const open = group.filter(item => !covered.some(range => range.path === item.path && range.start <= item.start && item.end <= range.end));
    if (open.length < minRepeats) continue;
    covered.push(...open);
    const occurrences = open.map(({ path, line }) => ({ path, line })).sort((left, right) => left.path.localeCompare(right.path) || left.line - right.line);
    result.push({ occurrences, elements: open[0].elements });
  }
  return result;
}

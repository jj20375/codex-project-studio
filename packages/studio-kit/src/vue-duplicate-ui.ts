/** @file 選配 vue-duplicate-ui 檢查：解析 .vue 單檔元件的 <template>，找出重複出現的 HTML 結構並提示抽成元件。純函式，不依賴 Vue 編譯器（專案未安裝依賴也能執行）；解析失敗的檔案略過，不中斷檢查。 */
import { globMatcher } from './glob';
import { duplicateFindings, groupDuplicates, isStyledClassList, isUiCandidate, type UiCandidate, type UiDuplicate, type UiSource } from './duplicate-ui';
import type { Finding, TextOf } from './types';
import type { DuplicateUiAdapter } from './validation';

/** HTML 中沒有結束標籤的元素。 */
const voidElements = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
/** 內容為原始文字、不解析標籤的元素。 */
const rawTextElements = new Set(['script', 'style', 'textarea']);
/** Vue 內建的結構標籤：只負責控制渲染，本身不算 HTML 元素，也不算已抽出的元件。 */
const builtinTags = new Set(['template', 'slot', 'component', 'transition', 'transition-group', 'keep-alive', 'teleport', 'suspense']);

/** 模板中的一個元素。 */
interface Element {
  /** 標籤原文，元件保留大小寫。 */ tag: string;
  /** 屬性名稱與值；沒有值的屬性為 null。 */ attributes: Array<{ name: string; value: string | null }>;
  /** 子節點：元素、靜態文字（#text）或插值（{}）。 */ children: Array<Element | '#text' | '{}'>;
  /** 開始標籤的字元位置。 */ start: number;
  /** 結束標籤之後的字元位置。 */ end: number;
}

/** 一段模板的結構摘要，欄位意義與 TSX 檢查相同。 */
interface Shape {
  /** 結構指紋：標籤、屬性名稱、靜態 class 與子結構；文字與插值內容不列入，只差資料的區塊視為相同。 */ key: string;
  /** 結構內的 HTML 元素數。 */ intrinsic: number;
  /** 結構內的元素數（Vue 內建結構標籤不計）。 */ elements: number;
  /** 結構內是否有帶長 class 的 HTML 元素。 */ styled: boolean;
}

/** 把文字切成靜態文字與 {{ }} 插值，依出現順序回傳；空白不列入。 @param text 兩個標籤之間的文字。 @returns 子節點標記。 */
function textParts(text: string): Array<'#text' | '{}'> {
  const parts: Array<'#text' | '{}'> = [];
  let rest = text;
  while (rest.length) {
    const open = rest.indexOf('{{');
    const close = open < 0 ? -1 : rest.indexOf('}}', open + 2);
    const before = open < 0 || close < 0 ? rest : rest.slice(0, open);
    if (before.trim()) parts.push('#text');
    if (open < 0 || close < 0) break;
    parts.push('{}');
    rest = rest.slice(close + 2);
  }
  return parts;
}

/** 解析 HTML 片段為元素樹；只需要結構，因此不處理實體字元，遇到無法配對的結束標籤直接略過。 @param input 原文與要解析的範圍。 @returns 最上層的子節點。 */
function parseFragment({ text, from, to }: { text: string; from: number; to: number }): Array<Element | '#text' | '{}'> {
  const root: Element = { tag: '#root', attributes: [], children: [], start: from, end: to };
  const stack: Element[] = [root];
  const current = () => stack[stack.length - 1];
  let pos = from;
  while (pos < to) {
    if (text.startsWith('<!--', pos)) {
      const close = text.indexOf('-->', pos + 4);
      pos = close < 0 || close >= to ? to : close + 3;
      continue;
    }
    const closing = /^<\/([A-Za-z][\w.:-]*)\s*>/.exec(text.slice(pos, Math.min(to, pos + 256)));
    if (closing) {
      const index = stack.map(element => element.tag).lastIndexOf(closing[1]);
      if (index > 0) {
        for (let level = stack.length - 1; level >= index; level--) stack[level].end = pos + closing[0].length;
        stack.length = index;
      }
      pos += closing[0].length;
      continue;
    }
    const opening = /^<([A-Za-z][\w.:-]*)/.exec(text.slice(pos, Math.min(to, pos + 256)));
    if (opening) {
      const element: Element = { tag: opening[1], attributes: [], children: [], start: pos, end: to };
      let cursor = pos + opening[0].length;
      let selfClosing = false;
      while (cursor < to) {
        const whitespace = /^\s+/.exec(text.slice(cursor, cursor + 64));
        if (whitespace) { cursor += whitespace[0].length; continue; }
        if (text.startsWith('/>', cursor)) { selfClosing = true; cursor += 2; break; }
        if (text[cursor] === '>') { cursor += 1; break; }
        const name = /^[^\s=/>"']+/.exec(text.slice(cursor, cursor + 256));
        if (!name) { cursor += 1; continue; }
        cursor += name[0].length;
        let value: string | null = null;
        const equals = /^\s*=\s*/.exec(text.slice(cursor, cursor + 64));
        if (equals) {
          cursor += equals[0].length;
          const quote = text[cursor];
          if (quote === '"' || quote === "'") {
            const end = text.indexOf(quote, cursor + 1);
            value = text.slice(cursor + 1, end < 0 ? to : end);
            cursor = end < 0 ? to : end + 1;
          } else {
            const bare = /^[^\s>]+/.exec(text.slice(cursor, cursor + 512));
            value = bare ? bare[0] : '';
            cursor += bare ? bare[0].length : 0;
          }
        }
        element.attributes.push({ name: name[0], value });
      }
      current().children.push(element);
      const lower = element.tag.toLowerCase();
      if (selfClosing || voidElements.has(lower)) element.end = cursor;
      else if (rawTextElements.has(lower)) {
        const close = text.toLowerCase().indexOf(`</${lower}`, cursor);
        const end = close < 0 || close >= to ? to : text.indexOf('>', close) + 1 || to;
        element.end = end;
        pos = end;
        continue;
      } else stack.push(element);
      pos = cursor;
      continue;
    }
    let next = pos + 1;
    while (next < to && text[next] !== '<') {
      if (text.startsWith('{{', next)) {
        const close = text.indexOf('}}', next + 2);
        next = close < 0 || close >= to ? to : close + 2;
      } else next++;
    }
    current().children.push(...textParts(text.slice(pos, next)));
    pos = next;
  }
  return root.children;
}

/** 取出單檔元件最上層的 <template> 區塊範圍；找不到或沒有結束標籤時回傳 null。 @param text .vue 原文。 @returns 區塊內容的起訖位置。 */
export function templateRange(text: string): { from: number; to: number } | null {
  const top = parseFragment({ text, from: 0, to: text.length });
  const template = top.find((node): node is Element => typeof node !== 'string' && node.tag === 'template');
  if (!template) return null;
  const from = text.indexOf('>', template.start) + 1;
  const to = text.lastIndexOf('</template', template.end);
  return from > 0 && to >= from ? { from, to } : null;
}

/** 統一屬性名稱寫法：v-bind:x 與 :x 相同、v-on:x 與 @x 相同。 @param name 屬性原文。 @returns 正規化後的名稱。 */
function attributeName(name: string): string {
  if (name.startsWith('v-bind:')) return ':' + name.slice('v-bind:'.length);
  if (name.startsWith('v-on:')) return '@' + name.slice('v-on:'.length);
  return name;
}

/** 產生元素的結構摘要。 @param element 模板元素。 @returns 結構摘要。 */
function describe(element: Element): Shape {
  const builtin = builtinTags.has(element.tag.toLowerCase());
  /** 全小寫且不含連字號的是 HTML 元素；元件（PascalCase 或含連字號）代表已經抽象過。 */
  const intrinsic = !builtin && /^[a-z][a-z0-9]*$/.test(element.tag);
  let styled = false;
  const attributes = element.attributes.map(({ name, value }) => {
    const normalized = attributeName(name);
    if (normalized !== 'class' || value === null) return normalized;
    const classes = value.split(/\s+/).filter(Boolean).sort();
    if (intrinsic && isStyledClassList(classes)) styled = true;
    return `class="${classes.join(' ')}"`;
  }).sort();
  const shapes = element.children.filter((child): child is Element => typeof child !== 'string').map(describe);
  let index = 0;
  const childKeys = element.children.map(child => (typeof child === 'string' ? child : shapes[index++].key));
  return {
    key: `<${element.tag} ${attributes.join(' ')}>${childKeys.join('')}</${element.tag}>`,
    intrinsic: (intrinsic ? 1 : 0) + shapes.reduce((sum, child) => sum + child.intrinsic, 0),
    elements: (builtin ? 0 : 1) + shapes.reduce((sum, child) => sum + child.elements, 0),
    styled: styled || shapes.some(child => child.styled),
  };
}

/** 由字元位置換算行數（從 1 起算）。 @param input 原文與位置。 @returns 行數。 */
function lineOf({ text, index }: { text: string; index: number }): number {
  let line = 1;
  for (let at = text.indexOf('\n'); at >= 0 && at < index; at = text.indexOf('\n', at + 1)) line++;
  return line;
}

/** 找出 .vue 模板中出現次數達門檻的相同結構；沒有 <template> 的檔案略過。 @param input 原始檔與門檻次數。 @returns 依區塊大小由大到小排列的重複組。 */
export function findVueDuplicateUi({ sources, minRepeats }: { sources: readonly UiSource[]; minRepeats: number }): UiDuplicate[] {
  const candidates: UiCandidate[] = [];
  for (const { path, text } of sources) {
    const range = templateRange(text);
    if (!range) continue;
    const visit = (element: Element) => {
      const shape = describe(element);
      if (isUiCandidate(shape)) candidates.push({ key: shape.key, path, line: lineOf({ text, index: element.start }), start: element.start, end: element.end, elements: shape.elements });
      for (const child of element.children) if (typeof child !== 'string') visit(child);
    };
    for (const node of parseFragment({ text, ...range })) if (typeof node !== 'string') visit(node);
  }
  return groupDuplicates({ candidates, minRepeats });
}

/** 依 adapter 設定分析符合的 .vue 檔並轉成規範問題；變動模式只回報至少有一個位置在變動檔案中的重複組。 @param input 設定、候選檔案、讀檔函式與變動清單。 @returns 重複 UI 問題。 */
export function checkVueDuplicateUi({ adapter, files, text, changed }: {
  adapter: DuplicateUiAdapter; files: readonly string[]; text: TextOf; changed: ReadonlySet<string> | null;
}): Finding[] {
  const matches = globMatcher(adapter.include);
  const sources = files.filter(path => path.endsWith('.vue') && matches(path)).flatMap(path => {
    const source = text(path);
    return source === undefined ? [] : [{ path, text: source }];
  });
  return duplicateFindings({ duplicates: findVueDuplicateUi({ sources, minRepeats: adapter.minRepeats }), rule: 'vue-duplicate-ui', changed });
}

/** @file 區塊註解提早結束的檢查：TS／JS 與 Vue 單檔元件的 script 區塊內，多行註解若含有「星號＋斜線」（常見於 glob 或正規式），註解會提早閉合，後面的說明文字被當成程式碼而讓 Vite 建置失敗。以簡易的詞法掃描找出落在程式碼裡的註解結尾；純函式，只比對呼叫端提供的檔案文字。 */
import { globMatcher } from './glob';
import type { Finding, TextOf } from './types';
import type { BlockCommentsAdapter } from './validation';

/** 同一檔案最多回報的筆數；一個提早閉合的註解常連帶產生多筆，避免淹沒輸出。 */
const maxFindingsPerFile = 20;
/** 會檢查內容的副檔名；其他檔案即使符合 include 也略過，避免把 CSS 或 Markdown 當成程式碼。 */
const scriptExtensions = /\.(?:[cm]?[jt]sx?|vue)$/;
/** 接在這些關鍵字後面的斜線是正規式開頭，而不是除號。 */
const regexKeywords = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
/** 前一個有效字元是這些符號時，斜線是正規式開頭。 */
const regexPrefixes = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);

/** 一段要掃描的程式碼。 */
interface Segment {
  /** 程式碼內容。 */ text: string;
  /** 這段內容第一個字元所在的行（從 1 開始），用於換算回原檔行號。 */ line: number;
}

/** 落在程式碼裡的註解結尾。 */
export interface StrayCommentEnd {
  /** 多出來的註解結尾所在行（相對於掃描的內容，從 1 開始）。 */ line: number;
  /** 在它之前最後一個區塊註解實際結束的行；沒有區塊註解時為 null。 */ closedAt: number | null;
}

/** 計算字串中某個位置所在的行。 @param input 文字與位置。 @returns 從 1 開始的行號。 */
function lineAt({ text, index }: { text: string; index: number }): number {
  let line = 1;
  for (let position = 0; position < index; position++) if (text[position] === '\n') line++;
  return line;
}

/** 取出要掃描的程式碼：Vue 單檔元件只取 script 區塊，其他檔案取全文。 @param input 檔案路徑與內容。 @returns 程式碼片段與起始行。 */
export function scriptSegments({ path, source }: { path: string; source: string }): Segment[] {
  if (!path.endsWith('.vue')) return [{ text: source, line: 1 }];
  const segments: Segment[] = [];
  for (const match of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    const start = (match.index ?? 0) + match[0].indexOf('>') + 1;
    segments.push({ text: match[1], line: lineAt({ text: source, index: start }) });
  }
  return segments;
}

/**
 * 以簡易詞法掃描找出落在程式碼裡的註解結尾。辨識字串、樣板字串（含巢狀 ${}）、單行與區塊註解，以及依前一個字元判斷的正規式字面值；
 * 這是啟發式判斷，不是完整的語法分析，極少見的寫法（例如乘號後面緊接正規式）可能誤判。
 * @param text 程式碼。
 * @returns 每個多出來的註解結尾。
 */
export function strayCommentEnds(text: string): StrayCommentEnd[] {
  const result: StrayCommentEnd[] = [];
  /** 目前所在的語境：程式碼（記錄大括號深度，供 ${} 判斷何時回到樣板字串）或樣板字串。 */
  const stack: Array<{ kind: 'code'; braces: number } | { kind: 'template' }> = [{ kind: 'code', braces: 0 }];
  let line = 1;
  let closedAt: number | null = null;
  /** 前一個有效的程式碼字元；識別字與字面值以 a 表示。 */
  let previous = '';
  /** 前一個識別字，判斷 return 等關鍵字後面的正規式。 */
  let previousWord = '';
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    const context = stack[stack.length - 1];
    if (char === '\n') {
      line++;
      index++;
      continue;
    }
    if (context.kind === 'template') {
      if (char === '\\') index += 2;
      else if (char === '`') {
        stack.pop();
        previous = 'a';
        index++;
      } else if (char === '$' && next === '{') {
        stack.push({ kind: 'code', braces: 0 });
        previous = '{';
        index += 2;
      } else index++;
      continue;
    }
    if (/\s/.test(char)) {
      index++;
      continue;
    }
    if (char === '/' && next === '/') {
      while (index < text.length && text[index] !== '\n') index++;
      continue;
    }
    if (char === '/' && next === '*') {
      const end = text.indexOf('*/', index + 2);
      const stop = end < 0 ? text.length : end + 2;
      for (let position = index; position < stop; position++) if (text[position] === '\n') line++;
      index = stop;
      if (end >= 0) closedAt = line;
      continue;
    }
    if (char === '*' && next === '/') {
      result.push({ line, closedAt });
      previous = '/';
      index += 2;
      continue;
    }
    if (char === '"' || char === "'") {
      index++;
      while (index < text.length && text[index] !== char && text[index] !== '\n') {
        if (text[index] === '\\' && text[index + 1] === '\n') line++;
        index += text[index] === '\\' ? 2 : 1;
      }
      if (text[index] === char) index++;
      previous = 'a';
      continue;
    }
    if (char === '`') {
      stack.push({ kind: 'template' });
      index++;
      continue;
    }
    if (char === '/' && (regexPrefixes.has(previous) || (previous === 'a' && regexKeywords.has(previousWord)))) {
      let inClass = false;
      let position = index + 1;
      while (position < text.length && text[position] !== '\n') {
        const current = text[position];
        if (current === '\\') {
          position += 2;
          continue;
        }
        if (current === '[') inClass = true;
        else if (current === ']') inClass = false;
        else if (current === '/' && !inClass) break;
        position++;
      }
      // 同一行找不到結尾就當成除號，避免把後面的程式吃掉
      if (text[position] === '/') {
        index = position + 1;
        while (index < text.length && /[a-z]/i.test(text[index])) index++;
        previous = 'a';
        previousWord = '';
        continue;
      }
    }
    if (/[A-Za-z0-9_$]/.test(char)) {
      const start = index;
      while (index < text.length && /[A-Za-z0-9_$]/.test(text[index])) index++;
      previousWord = text.slice(start, index);
      previous = 'a';
      continue;
    }
    if (char === '{' && context.kind === 'code') context.braces++;
    if (char === '}' && context.kind === 'code') {
      if (context.braces === 0 && stack.length > 1) {
        stack.pop();
        index++;
        continue;
      }
      context.braces--;
    }
    previous = char;
    previousWord = '';
    index++;
  }
  return result;
}

/** 檢查設定範圍內的檔案，回報提早閉合的區塊註解。 @param input 設定、要檢查的檔案與讀檔函式。 @returns 問題清單。 */
export function checkBlockComments({ adapter, files, text }: { adapter: BlockCommentsAdapter; files: readonly string[]; text: TextOf }): Finding[] {
  const matches = globMatcher(adapter.include);
  const findings: Finding[] = [];
  for (const path of files) {
    if (!matches(path) || !scriptExtensions.test(path)) continue;
    const source = text(path);
    if (source === undefined) continue;
    let count = 0;
    for (const segment of scriptSegments({ path, source })) {
      for (const stray of strayCommentEnds(segment.text)) {
        if (count >= maxFindingsPerFile) break;
        const where = stray.closedAt === null ? '' : `第 ${segment.line + stray.closedAt - 1} 行的`;
        findings.push({
          rule: 'block-comments',
          path,
          line: segment.line + stray.line - 1,
          message: `區塊註解提早結束：${where}多行註解內含 */（常見於 glob 的 **/ 或正規式），後面的文字被當成程式碼，建置會失敗；請改用 // 註解，或把 */ 拆開寫`,
        });
        count++;
      }
    }
  }
  return findings;
}

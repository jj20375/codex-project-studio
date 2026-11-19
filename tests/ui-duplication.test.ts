/** @file 驗證重複 UI 偵測：只差資料的區塊視為重複、只回報最外層、已抽成元件或未達門檻的結構不誤報。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicateUi } from '../apps/api/src/ui-duplication';

/** 結構相同、只差文字與資料的卡片。 @param input 標題與內容變數名稱。 @returns JSX 片段。 */
const card = ({ title, value }: { title: string; value: string }) =>
  `<section className="card"><h2>${title}</h2><p>{${value}}</p></section>`;

test('跨檔出現三次的相同結構回報一次，位置依路徑與行數排序', () => {
  const result = findDuplicateUi({ minRepeats: 3, sources: [
    { path: 'b/Orders.tsx', text: `export const A = () => <main>\n${card({ title: '訂單', value: 'orders' })}\n</main>;\n` },
    { path: 'a/Home.tsx', text: `export const B = () => <div>\n${card({ title: '客戶', value: 'customers' })}\n${card({ title: '商品', value: 'products' })}\n</div>;\n` },
  ] });
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].occurrences, [{ path: 'a/Home.tsx', line: 2 }, { path: 'a/Home.tsx', line: 3 }, { path: 'b/Orders.tsx', line: 2 }]);
});

test('外層已回報時，內層子結構不重複回報；未達門檻不回報', () => {
  const block = `<article><header><h3>標題</h3><span>說明</span></header><p>內容</p></article>`;
  const repeated = findDuplicateUi({ minRepeats: 3, sources: [{ path: 'Page.tsx', text: `export const P = () => <>${block}${block}${block}</>;\n` }] });
  assert.equal(repeated.length, 1);
  assert.equal(repeated[0].elements, 5);
  assert.deepEqual(findDuplicateUi({ minRepeats: 3, sources: [{ path: 'Page.tsx', text: `export const P = () => <>${block}${block}</>;\n` }] }), []);
});

test('長 className 的單一元素重複三次會回報，改用元件或 map 後不回報', () => {
  const button = `<button className="rounded px-4 py-2 bg-blue-600 text-white" onClick={save}>儲存</button>`;
  assert.equal(findDuplicateUi({ minRepeats: 3, sources: [{ path: 'Form.tsx', text: `export const F = () => <div>${button}${button}${button}</div>;\n` }] }).length, 1);
  const component = `<Button variant="primary" onClick={save}>儲存</Button>`;
  assert.deepEqual(findDuplicateUi({ minRepeats: 3, sources: [{ path: 'Form.tsx', text: `export const F = () => <div>${component}${component}${component}</div>;\n` }] }), []);
  const mapped = `export const L = () => <ul>{items.map(item => <li key={item.id} className="flex gap-2 p-2 border"><span>{item.name}</span></li>)}</ul>;\n`;
  assert.deepEqual(findDuplicateUi({ minRepeats: 3, sources: [{ path: 'List.tsx', text: mapped }] }), []);
});

test('樣式不同的相似結構不視為重複', () => {
  const variant = (tone: string) => `<div className="${tone}"><b>a</b><i>b</i></div>`;
  assert.deepEqual(findDuplicateUi({ minRepeats: 3, sources: [{ path: 'V.tsx', text: `export const V = () => <>${variant('x')}${variant('y')}${variant('z')}</>;\n` }] }), []);
});

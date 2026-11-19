/** @file 驗證 studio-kit 的重複 UI 偵測與 apps/api 版本行為一致，並驗證變動模式只回報涉及變動檔案的重複組。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { checkDuplicateUi, findDuplicateUi } from '../packages/studio-kit/src/duplicate-ui';

/** 結構相同、只差文字與資料的卡片。 @param input 標題與內容變數名稱。 @returns JSX 片段。 */
const card = ({ title, value }: { title: string; value: string }) => `<section className="card"><h2>${title}</h2><p>{${value}}</p></section>`;

test('跨檔出現三次的相同結構回報一次，位置依路徑與行數排序', () => {
  const result = findDuplicateUi({ typescript: ts, minRepeats: 3, sources: [
    { path: 'b/Orders.tsx', text: `export const A = () => <main>\n${card({ title: '訂單', value: 'orders' })}\n</main>;\n` },
    { path: 'a/Home.tsx', text: `export const B = () => <div>\n${card({ title: '客戶', value: 'customers' })}\n${card({ title: '商品', value: 'products' })}\n</div>;\n` },
  ] });
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].occurrences, [{ path: 'a/Home.tsx', line: 2 }, { path: 'a/Home.tsx', line: 3 }, { path: 'b/Orders.tsx', line: 2 }]);
});

test('外層已回報時內層不重複回報；未達門檻、改用元件或 map 都不回報', () => {
  const block = '<article><header><h3>標題</h3><span>說明</span></header><p>內容</p></article>';
  const repeated = findDuplicateUi({ typescript: ts, minRepeats: 3, sources: [{ path: 'Page.tsx', text: `export const P = () => <>${block}${block}${block}</>;\n` }] });
  assert.equal(repeated.length, 1);
  assert.equal(repeated[0].elements, 5);
  assert.deepEqual(findDuplicateUi({ typescript: ts, minRepeats: 3, sources: [{ path: 'Page.tsx', text: `export const P = () => <>${block}${block}</>;\n` }] }), []);
  const component = '<Button variant="primary" onClick={save}>儲存</Button>';
  assert.deepEqual(findDuplicateUi({ typescript: ts, minRepeats: 3, sources: [{ path: 'Form.tsx', text: `export const F = () => <div>${component}${component}${component}</div>;\n` }] }), []);
  const button = '<button className="rounded px-4 py-2 bg-blue-600 text-white" onClick={save}>儲存</button>';
  assert.equal(findDuplicateUi({ typescript: ts, minRepeats: 3, sources: [{ path: 'Form.tsx', text: `export const F = () => <div>${button}${button}${button}</div>;\n` }] }).length, 1);
});

test('轉成規範問題時附上其他位置；變動模式只回報涉及變動檔案的重複組', () => {
  const files: Record<string, string> = {
    'web/Home.tsx': `export const H = () => <div>\n${card({ title: '甲', value: 'a' })}\n${card({ title: '乙', value: 'b' })}\n${card({ title: '丙', value: 'c' })}\n</div>;\n`,
    'web/Note.ts': 'export const note = 1;\n',
  };
  const adapter = { include: ['web/**/*.tsx'], minRepeats: 3 };
  const findings = checkDuplicateUi({ adapter, files: Object.keys(files), text: path => files[path], typescript: ts, changed: null });
  assert.deepEqual(findings, [{
    rule: 'tsx-duplicate-ui', path: 'web/Home.tsx', line: 2,
    message: '相同的 UI 結構出現 3 次（另見 web/Home.tsx:3、web/Home.tsx:4），請抽成元件或改用陣列 map 渲染',
  }]);
  assert.deepEqual(checkDuplicateUi({ adapter, files: Object.keys(files), text: path => files[path], typescript: ts, changed: new Set(['web/Other.tsx']) }), []);
});

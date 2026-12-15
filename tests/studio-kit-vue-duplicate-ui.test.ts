/** @file 驗證 studio-kit 的 Vue 重複 UI 偵測：解析單檔元件的 <template>（不受 script、註解、空元素與巢狀 template 干擾），判斷標準與 TSX 檢查一致，並驗證變動模式與引擎串接。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkProject } from '../packages/studio-kit/src/engine';
import { checkVueDuplicateUi, findVueDuplicateUi, templateRange } from '../packages/studio-kit/src/vue-duplicate-ui';

/** 結構相同、只差文字與資料的卡片。 @param input 標題與內容變數名稱。 @returns 模板片段。 */
const card = ({ title, value }: { title: string; value: string }) => `<section class="card"><h2>${title}</h2><p>{{ ${value} }}</p></section>`;
/** 把模板內容包成單檔元件。 @param input 模板內容與 script 內容。 @returns .vue 原文。 */
const sfc = ({ template, script = '' }: { template: string; script?: string }) => `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n${template}\n</template>\n`;

test('跨檔出現三次的相同結構回報一次，位置依路徑與行數排序', () => {
  const result = findVueDuplicateUi({ minRepeats: 3, sources: [
    { path: 'b/Orders.vue', text: sfc({ template: `<main>\n${card({ title: '訂單', value: 'orders' })}\n</main>` }) },
    { path: 'a/Home.vue', text: sfc({ template: `<div>\n${card({ title: '客戶', value: 'customers' })}\n${card({ title: '商品', value: 'products' })}\n</div>` }) },
  ] });
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].occurrences, [{ path: 'a/Home.vue', line: 7 }, { path: 'a/Home.vue', line: 8 }, { path: 'b/Orders.vue', line: 7 }]);
});

test('外層已回報時內層不重複回報；未達門檻、改用元件都不回報；帶長 class 的單一元素也算', () => {
  const block = '<article><header><h3>標題</h3><span>說明</span></header><p>內容</p></article>';
  const repeated = findVueDuplicateUi({ minRepeats: 3, sources: [{ path: 'Page.vue', text: sfc({ template: `<div>${block}${block}${block}</div>` }) }] });
  assert.equal(repeated.length, 1);
  assert.equal(repeated[0].elements, 5);
  assert.deepEqual(findVueDuplicateUi({ minRepeats: 3, sources: [{ path: 'Page.vue', text: sfc({ template: `<div>${block}${block}</div>` }) }] }), []);
  const component = '<BaseButton variant="primary" @click="save">儲存</BaseButton>';
  assert.deepEqual(findVueDuplicateUi({ minRepeats: 3, sources: [{ path: 'Form.vue', text: sfc({ template: `<div>${component}${component}${component}</div>` }) }] }), []);
  const kebab = '<base-card title="x"><p>內容</p></base-card>';
  assert.deepEqual(findVueDuplicateUi({ minRepeats: 3, sources: [{ path: 'Form.vue', text: sfc({ template: `<div>${kebab}${kebab}${kebab}</div>` }) }] }), [], '含連字號的標籤是元件，不算 HTML 元素');
  const button = '<button class="rounded px-4 py-2 bg-blue-600 text-white" @click="save">儲存</button>';
  assert.equal(findVueDuplicateUi({ minRepeats: 3, sources: [{ path: 'Form.vue', text: sfc({ template: `<div>${button}${button}${button}</div>` }) }] }).length, 1);
});

test('屬性只比名稱：v-bind:x 與 :x、v-on:x 與 @x 視為相同；靜態 class 不分順序；插值內容不同仍算相同結構', () => {
  const variants = [
    '<li class="row item"><span :title="a">{{ a }}</span><em @click="go(a)">看</em><b>!</b></li>',
    '<li class="item row"><span v-bind:title="b">{{ b.name }}</span><em v-on:click="go(b)">看</em><b>!</b></li>',
    '<li class="row  item"><span :title="c">{{ c }}</span><em @click="other">看</em><b>!</b></li>',
  ];
  assert.equal(findVueDuplicateUi({ minRepeats: 3, sources: [{ path: 'List.vue', text: sfc({ template: `<ul>${variants.join('\n')}</ul>` }) }] }).length, 1);
  const differentClass = variants.slice(0, 2).concat('<li class="row other"><span :title="c">{{ c }}</span><em @click="x">看</em><b>!</b></li>');
  assert.deepEqual(findVueDuplicateUi({ minRepeats: 3, sources: [{ path: 'List.vue', text: sfc({ template: `<ul>${differentClass.join('\n')}</ul>` }) }] }), []);
});

test('script 內的比較符號與字串、HTML 註解、空元素、自閉合元件與巢狀 template 都不會破壞解析', () => {
  const row = '<div class="field"><label>名稱</label><input v-model="name"><img src="a.png"><Hint /></div>';
  const template = `<form>\n<!-- <section><h2>被註解掉的</h2><p>x</p></section> -->\n<template v-if="ready">\n${row}\n${row}\n</template>\n<template v-else>${row}</template>\n<p>{{ a < b ? '<br>' : '' }}</p>\n</form>`;
  const script = "const html = '<template><div><p>假的</p></div></template>';\nconst less = 1 < 2 && 3 > 2;";
  const text = sfc({ template, script });
  const range = templateRange(text);
  assert.ok(range);
  assert.ok(text.slice(range.from, range.to).includes('<form>'));
  assert.ok(!text.slice(range.from, range.to).includes('const html'));
  const result = findVueDuplicateUi({ minRepeats: 3, sources: [{ path: 'Form.vue', text }] });
  assert.equal(result.length, 1, JSON.stringify(result));
  assert.deepEqual(result[0].occurrences.map(item => item.line), [10, 11, 13]);
  assert.equal(result[0].elements, 5, '巢狀 template 不計入元素數，自閉合元件與空元素各算一個');
});

test('沒有 template、標籤沒有結束或格式殘缺的檔案不丟錯，只是不回報', () => {
  const broken = ['<script setup>const a = 1</script>', '<template><div><p>未結束', '<template><div class="a" <p>x</p></div></template>', ''];
  for (const text of broken) assert.doesNotThrow(() => findVueDuplicateUi({ minRepeats: 2, sources: [{ path: 'X.vue', text }] }));
  assert.equal(templateRange('<script setup>const a = 1</script>'), null);
});

test('轉成規範問題時附上其他位置並使用 vue-duplicate-ui；只看 include 內的 .vue；變動模式只回報涉及變動檔案的重複組', () => {
  const files: Record<string, string> = {
    'web/Home.vue': sfc({ template: `<div>\n${card({ title: '甲', value: 'a' })}\n${card({ title: '乙', value: 'b' })}\n${card({ title: '丙', value: 'c' })}\n</div>` }),
    'web/note.ts': 'export const note = 1;\n',
    'other/Copy.vue': sfc({ template: `<div>\n${card({ title: '丁', value: 'd' })}\n</div>` }),
  };
  const adapter = { include: ['web/**/*.vue'], minRepeats: 3 };
  const findings = checkVueDuplicateUi({ adapter, files: Object.keys(files), text: path => files[path], changed: null });
  assert.deepEqual(findings, [{
    rule: 'vue-duplicate-ui', path: 'web/Home.vue', line: 7,
    message: '相同的 UI 結構出現 3 次（另見 web/Home.vue:8、web/Home.vue:9），請抽成元件或改用陣列 map 渲染',
  }]);
  assert.deepEqual(checkVueDuplicateUi({ adapter, files: Object.keys(files), text: path => files[path], changed: new Set(['web/Other.vue']) }), []);
});

/** 以最小規範執行引擎。 @param input adapters、例外與檔案。 @returns 引擎結果。 */
function run({ adapters, exceptions = [], files }: { adapters: Record<string, unknown>; exceptions?: unknown[]; files: Record<string, string> }) {
  const conventionsText = JSON.stringify({ schemaVersion: 1, name: 'vue-test', version: '1.0.0', adapters, exceptions });
  return checkProject({ conventionsText, lockText: null, files: Object.keys(files), read: path => (path in files ? { text: files[path] } : { skipped: '不存在' }), changed: null });
}

test('引擎：設定 vue-duplicate-ui 就執行且不需要 typescript；沒設定的選配規則列在 inactiveRules；例外依是否執行判斷過期', () => {
  const page = sfc({ template: `<div>${card({ title: '甲', value: 'a' })}${card({ title: '乙', value: 'b' })}${card({ title: '丙', value: 'c' })}</div>` });
  const adapters = { 'vue-duplicate-ui': { include: ['web/**/*.vue'] } };
  const found = run({ adapters, files: { 'web/Page.vue': page } });
  assert.deepEqual(found.findings.map(finding => finding.rule).filter(rule => rule !== 'lock'), ['vue-duplicate-ui'], '測試未建立 lock，只看重複 UI');
  assert.deepEqual(found.skippedRules, []);
  assert.deepEqual(found.inactiveRules, ['tsx-duplicate-ui', 'block-comments', 'ddl', 'file-length', 'deploy']);
  assert.deepEqual(run({ adapters: {}, files: {} }).inactiveRules, ['tsx-duplicate-ui', 'vue-duplicate-ui', 'block-comments', 'ddl', 'file-length', 'deploy']);
  const exception = { rule: 'vue-duplicate-ui', path: 'web/Old.vue', reason: '沿用既有版面結構', approvedBy: '工程主管' };
  assert.deepEqual(run({ adapters, exceptions: [exception], files: { 'web/Page.vue': '<template><p>x</p></template>' } }).staleExceptions, [{ rule: 'vue-duplicate-ui', path: 'web/Old.vue' }]);
  assert.deepEqual(run({ adapters: {}, exceptions: [exception], files: {} }).staleExceptions, [], '沒有設定 adapter 時規則沒有執行，例外不能判定為過期');
});

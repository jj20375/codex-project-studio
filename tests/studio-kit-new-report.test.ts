/** @file 驗證 new 的報告組成、結束碼、文字輸出與範本清單輸出。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyNewReport, exitCodeOfNew, formatNewText, formatRecipeList, newReportFromPlan } from '../packages/studio-kit/src/new-report';
import type { CheckReport } from '../packages/studio-kit/src/report';
import { parseRecipe, type Recipe } from '../packages/studio-kit/src/validation';

const recipe = parseRecipe(JSON.stringify({
  schemaVersion: 1, id: 'api-module', name: 'API 模組', description: '建立模組',
  params: { withTests: { type: 'boolean', default: true, description: '產生測試' }, kind: { type: 'enum', values: ['read', 'crud'], default: 'read', description: '種類' }, route: { type: 'string', description: '路由' } },
  files: [{ template: 'a.tpl', target: 'a.ts' }],
})).value as Recipe;

const plan = {
  create: [{ path: 'src/orders.ts', text: 'x' }],
  inserts: [{ path: 'src/app.ts', marker: 'studio:list', text: 'Orders,' }],
  skipped: [{ path: 'src/app.ts', marker: 'studio:imports', reason: '內容已存在' }],
  manual: [{ path: 'src/menu.ts', marker: 'studio:menu', text: 'a\nb', reason: '找不到標記 studio:menu' }],
  conflicts: [],
  edits: [],
  next: ['請新增 migration'],
};

test('由變更清單組成報告，結束碼依錯誤、衝突與寫入後檢查決定', () => {
  const report = newReportFromPlan({ recipe, name: 'orders', params: { withTests: true }, plan });
  assert.deepEqual(report.recipe, { id: 'api-module', name: 'API 模組' });
  assert.deepEqual(report.create, ['src/orders.ts']);
  assert.deepEqual(report.modify, [{ path: 'src/app.ts', marker: 'studio:list', text: 'Orders,' }]);
  assert.equal(report.applied, false);
  assert.equal(exitCodeOfNew({ report, yes: false }), 0);
  assert.equal(exitCodeOfNew({ report: { ...report, conflicts: ['src/orders.ts'] }, yes: false }), 0);
  assert.equal(exitCodeOfNew({ report: { ...report, conflicts: ['src/orders.ts'] }, yes: true }), 1);
  assert.equal(exitCodeOfNew({ report: { ...report, applied: true, check: { ok: false } as CheckReport }, yes: true }), 1);
  assert.equal(exitCodeOfNew({ report: emptyNewReport([{ path: '--route', message: '必填參數' }]), yes: true }), 2);
});

test('文字輸出列出新增、修改、略過、手動、提示，預覽時說明加 --yes', () => {
  const text = formatNewText({ report: newReportFromPlan({ recipe, name: 'orders', params: { withTests: true, kind: 'read' }, plan }), color: false });
  assert.match(text, /^studio new：api-module（API 模組）orders\n參數：withTests=true、kind=read\n/);
  assert.match(text, /\+ 新增  src\/orders\.ts/);
  assert.match(text, /~ 修改  src\/app\.ts（studio:list）/);
  assert.match(text, /= 略過  src\/app\.ts（studio:imports）：內容已存在/);
  assert.match(text, /! 手動  src\/menu\.ts（studio:menu）：找不到標記 studio:menu\n {4}請加入：\n {8}a\n {8}b/);
  const crlf = formatNewText({ report: { ...newReportFromPlan({ recipe, name: 'orders', params: {}, plan }), manual: [{ path: 'm.ts', marker: 'studio:m', text: 'a\r\nb', reason: 'r' }] }, color: false });
  assert.ok(!crlf.includes('\r'));
  assert.match(text, /結果：尚未寫入；確認清單後加上 --yes 套用/);
  assert.match(text, /後續：\n {4}- 請新增 migration\n$/);
  assert.ok(!text.includes('\u001b['));
  const failed = formatNewText({ report: emptyNewReport([{ path: '--route', message: '必填參數' }]), color: false });
  assert.match(failed, /✗ 錯誤  --route\n {4}必填參數\n結果：有 1 個錯誤\n$/);
  const written = formatNewText({ report: { ...newReportFromPlan({ recipe, name: 'orders', params: {}, plan }), applied: true, errors: [{ path: '(檢查)', message: '檔案已寫入，但寫入後檢查失敗' }] }, color: false });
  assert.match(written, /結果：檔案已寫入，但有 1 個錯誤\n/);
  assert.ok(!written.includes('未寫入任何檔案'));
});

test('範本清單列出參數用法與預設值；沒有範本時說明', () => {
  const text = formatRecipeList({ entries: [{ id: recipe.id, name: recipe.name, description: recipe.description, params: recipe.params }], errors: [] });
  assert.match(text, /api-module  API 模組：建立模組/);
  assert.match(text, /--with-tests \/ --no-with-tests（預設 true）產生測試/);
  assert.match(text, /--kind read\|crud（預設 read）種類/);
  assert.match(text, /--route <值>（必填）路由/);
  assert.equal(formatRecipeList({ entries: [], errors: [] }), '此專案沒有範本\n');
  assert.match(formatRecipeList({ entries: [], errors: [{ path: 'bad/recipe.json:id', message: '錯' }] }), /✗ 範本設定錯誤  bad\/recipe\.json:id/);
});

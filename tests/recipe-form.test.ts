/** @file 驗證功能範本表單的參數組成、必填判斷與驗收統計；純函式測試，不連線。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildParams, countFindings, currentFields, initialFields, isFeatureNameValid, missingParams, resolveRecipe, ruleSkipped, visibleRules } from '../apps/web/src/components/recipeForm';
import type { RecipeEntry } from '../apps/web/src/components/api';

const recipe: RecipeEntry = {
  id: 'crud', name: 'CRUD', description: '建立資料表管理功能',
  params: {
    title: { type: 'string', description: '畫面標題', default: '{{name.kebab}} 管理' },
    owner: { type: 'string', description: '負責人' },
    table: { type: 'string', description: '資料表', default: 'items', pattern: '^[a-z_]+$' },
    layout: { type: 'enum', description: '版型', values: ['list', 'grid'], default: 'grid' },
    withTests: { type: 'boolean', description: '產生測試', default: true },
  },
};

test('預設值：佔位符預設留空、一般預設預填、enum 與 boolean 取預設', () => {
  assert.deepEqual(initialFields(recipe.params), { title: '', owner: '', table: 'items', layout: 'grid', withTests: true });
});

test('佔位符預設且未填的字串不送出，讓 studio 套用預設', () => {
  const params = buildParams({ params: recipe.params, fields: { ...initialFields(recipe.params), owner: ' alice ' } });
  assert.equal('title' in params, false);
  assert.equal(params.owner, 'alice');
});

test('清空有一般預設的字串時不送出；有填寫則送出', () => {
  assert.equal('table' in buildParams({ params: recipe.params, fields: { ...initialFields(recipe.params), table: '  ' } }), false);
  assert.equal(buildParams({ params: recipe.params, fields: { ...initialFields(recipe.params), table: 'orders' } }).table, 'orders');
});

test('boolean 一律送出，包含 false；enum 送出選取值', () => {
  const params = buildParams({ params: recipe.params, fields: { ...initialFields(recipe.params), withTests: false, layout: 'list' } });
  assert.equal(params.withTests, false);
  assert.equal(params.layout, 'list');
});

test('沒有預設的字串為必填，空白不算填寫', () => {
  assert.deepEqual(missingParams({ params: recipe.params, fields: initialFields(recipe.params) }), ['owner']);
  assert.deepEqual(missingParams({ params: recipe.params, fields: { ...initialFields(recipe.params), owner: '   ' } }), ['owner']);
  assert.deepEqual(missingParams({ params: recipe.params, fields: { ...initialFields(recipe.params), owner: 'bob' } }), []);
});

test('功能代號須為小寫英數字與連字號', () => {
  assert.equal(isFeatureNameValid('customer-management'), true);
  assert.equal(isFeatureNameValid('Customer'), false);
  assert.equal(isFeatureNameValid('a--b'), false);
  assert.equal(isFeatureNameValid(''), false);
});

test('選擇的範本已不存在時回到第一個範本；沒有範本時為 null', () => {
  const other: RecipeEntry = { ...recipe, id: 'page' };
  assert.equal(resolveRecipe({ recipes: [recipe, other], choice: 'page' })?.id, 'page');
  assert.equal(resolveRecipe({ recipes: [recipe, other], choice: 'removed' })?.id, 'crud');
  assert.equal(resolveRecipe({ recipes: [], choice: 'crud' }), null);
  assert.equal(resolveRecipe({ recipes: undefined, choice: '' }), null);
});

test('欄位只屬於編輯當下的範本，切換或範本被移除後回到預設', () => {
  const edited = { recipeId: 'crud', fields: { ...initialFields(recipe.params), owner: 'carol' } };
  assert.equal(currentFields({ recipe, edited }).owner, 'carol');
  assert.equal(currentFields({ recipe: { ...recipe, id: 'page' }, edited }).owner, '');
  assert.equal(currentFields({ recipe, edited: null }).owner, '');
});

test('問題統計：已核准例外與警告都不計入未通過', () => {
  const counts = countFindings([
    { rule: 'naming', path: 'a', message: 'x' },
    { rule: 'naming', path: 'b', message: 'x', exception: { reason: 'r', approvedBy: 'me' } },
    { rule: 'headers', path: 'c', message: 'x' },
    { rule: 'file-length', path: 'd', message: 'x', severity: 'warning' },
  ]);
  assert.deepEqual(counts.failed, { naming: 1, headers: 1 });
  assert.deepEqual(counts.warnings, { 'file-length': 1 });
  assert.equal(counts.excepted, 1);
});

test('ruleSkipped：報告的 skippedRules 列出的規則視為未執行（不可顯示成通過），其他規則不受影響', () => {
  assert.equal(ruleSkipped({ rule: 'tsx-duplicate-ui', skippedRules: ['tsx-duplicate-ui'] }), true);
  assert.equal(ruleSkipped({ rule: 'naming', skippedRules: ['tsx-duplicate-ui'] }), false);
  assert.equal(ruleSkipped({ rule: 'tsx-duplicate-ui', skippedRules: [] }), false);
});

test('visibleRules：規範沒設定的選配規則不列出（Vue 專案不顯示 TSX 重複 UI），順序不變；舊報告沒有 inactiveRules 時全部列出', () => {
  const rules = ['lock', 'naming', 'tsx-duplicate-ui', 'vue-duplicate-ui'] as const;
  assert.deepEqual(visibleRules({ rules, inactiveRules: ['tsx-duplicate-ui'] }), ['lock', 'naming', 'vue-duplicate-ui']);
  assert.deepEqual(visibleRules({ rules, inactiveRules: [] }), [...rules]);
});

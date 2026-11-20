/** @file 驗證範本載入（佔位符與條件的關聯檢查）、參數解析與錯誤、變更清單的五種分類與路徑安全。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameVariants } from '../packages/studio-kit/src/names';
import { isSafeTarget, loadRecipe, parseRecipeArgs, planRecipe, projectValues, type LoadedRecipe } from '../packages/studio-kit/src/recipes';
import { parseConventions, type Conventions } from '../packages/studio-kit/src/validation';

const conventions = parseConventions(JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', variables: { rootNamespace: 'MyApp' } })).value as Conventions;
const project = projectValues(conventions);
const names = nameVariants('customer-orders')!;

/** 合法的範本與範本檔。 */
const recipe = {
  schemaVersion: 1, id: 'api-module', name: 'API 模組', description: '建立模組',
  params: {
    route: { type: 'string', default: '{{name.kebab}}', pattern: '^[a-z0-9/-]+$', description: '路由' },
    withTests: { type: 'boolean', default: false, description: '測試' },
    kind: { type: 'enum', values: ['read', 'crud'], default: 'read', description: '種類' },
  },
  files: [
    { template: 'controller.ts.tpl', target: 'src/{{name.kebab}}/{{name.kebab}}.controller.ts' },
    { template: 'test.ts.tpl', target: 'tests/{{name.kebab}}.test.ts', when: 'withTests' },
    { template: 'crud.ts.tpl', target: 'src/{{name.kebab}}/crud.ts', when: 'kind=crud' },
  ],
  inserts: [
    { target: 'src/app.ts', marker: 'studio:imports', text: "import { {{name.pascal}} } from './{{name.kebab}}/{{name.kebab}}.controller';" },
    { target: 'src/app.ts', marker: 'studio:list', text: '{{name.pascal}},' },
    { target: 'src/missing.ts', marker: 'studio:x', text: 'x' },
  ],
  next: ['命名空間 {{project.rootNamespace}}'],
};
/** 範本資料夾內容。 */
const files = new Map([
  ['recipe.json', JSON.stringify(recipe)],
  ['controller.ts.tpl', "export class {{name.pascal}} { route = '{{param.route}}'; }\n<p>{{ count }}</p>\n"],
  ['test.ts.tpl', '// {{name.kebab}}\n'],
  ['crud.ts.tpl', '// crud\n'],
]);

/** 載入成功的範本，讓後續測試不必重複斷言。 @returns 範本。 */
function loaded(): LoadedRecipe {
  const result = loadRecipe({ id: 'api-module', files, conventions });
  assert.deepEqual(result.errors, []);
  return result.value as LoadedRecipe;
}

test('載入時檢查資料夾名稱、範本檔、佔位符與 when 條件', () => {
  loaded();
  const broken = { ...recipe, id: 'other', files: [
    { template: 'nope.tpl', target: 'src/{{param.missing}}.ts' },
    { template: 'test.ts.tpl', target: 'a.ts', when: 'route' },
    { template: 'test.ts.tpl', target: 'b.ts', when: 'kind=delete' },
    { template: 'test.ts.tpl', target: 'c.ts', when: 'withTests=true' },
  ], params: { ...recipe.params, label: { type: 'string', default: '{{param.route}}', description: '不可引用參數' } } };
  const result = loadRecipe({ id: 'api-module', files: new Map([...files, ['recipe.json', JSON.stringify(broken)]]), conventions });
  assert.equal(result.value, null);
  assert.deepEqual(result.errors.map(error => error.path), [
    'recipe.json:id',
    'recipe.json:files[0].template',
    'recipe.json:files[0].target',
    'recipe.json:files[1].when',
    'recipe.json:files[2].when',
    'recipe.json:files[3].when',
    'recipe.json:params.label.default',
  ]);
  assert.deepEqual(loadRecipe({ id: 'api-module', files: new Map(), conventions }).errors, [{ path: 'recipe.json', message: '缺少 recipe.json' }]);
  const unknownVariable = loadRecipe({ id: 'api-module', files: new Map([...files, ['test.ts.tpl', '{{project.missing}}']]), conventions });
  assert.deepEqual(unknownVariable.errors.map(error => error.path), ['test.ts.tpl']);
});

test('參數解析：預設值、是非取反、字串格式、選項、必填、重複、未知與缺值', () => {
  const { recipe: parsed } = loaded();
  assert.deepEqual(parseRecipeArgs({ recipe: parsed, args: [], names, project }).value, { route: 'customer-orders', withTests: false, kind: 'read' });
  assert.deepEqual(parseRecipeArgs({ recipe: parsed, args: ['--route', 'orders/v2', '--with-tests', '--kind', 'crud'], names, project }).value, { route: 'orders/v2', withTests: true, kind: 'crud' });
  assert.equal(parseRecipeArgs({ recipe: parsed, args: ['--no-with-tests'], names, project }).value?.withTests, false);
  const errors = (args: string[]) => parseRecipeArgs({ recipe: parsed, args, names, project }).errors.map(error => error.path);
  assert.deepEqual(errors(['--route', 'Orders']), ['--route']);
  assert.deepEqual(errors(['--kind', 'delete']), ['--kind']);
  assert.deepEqual(errors(['--color', 'red']), ['--color']);
  assert.deepEqual(errors(['--route']), ['--route']);
  assert.deepEqual(errors(['--with-tests', '--no-with-tests']), ['--no-with-tests']);
  assert.deepEqual(errors(['--no-route']), ['--no-route']);
  assert.deepEqual(errors(['extra']), ['extra']);
  assert.deepEqual(errors(['--__proto__', 'x']), ['--__proto__']);
  const required = { ...parsed, params: { label: { type: 'string' as const, description: '必填' } } };
  assert.deepEqual(parseRecipeArgs({ recipe: required, args: [], names, project }).errors.map(error => error.path), ['--label']);
});

test('變更清單：新增、插入、略過、手動、衝突與 next', () => {
  const recipeValue = loaded();
  const existing = new Map([
    ['src/app.ts', "import { Status } from './status';\n// studio:imports\nexport const list = [\n  Status,\n  CustomerOrders,\n  // studio:list\n];\n"],
    ['tests/customer-orders.test.ts', 'old'],
  ]);
  const result = planRecipe({
    loaded: recipeValue, names, params: { route: 'orders', withTests: true, kind: 'read' }, project,
    exists: path => existing.has(path), readText: path => existing.get(path) ?? null,
  });
  assert.deepEqual(result.errors, []);
  const plan = result.value!;
  assert.deepEqual(plan.create, [{ path: 'src/customer-orders/customer-orders.controller.ts', text: "export class CustomerOrders { route = 'orders'; }\n<p>{{ count }}</p>\n" }]);
  assert.deepEqual(plan.conflicts, ['tests/customer-orders.test.ts']);
  assert.deepEqual(plan.inserts.map(item => item.marker), ['studio:imports']);
  assert.deepEqual(plan.skipped, [{ path: 'src/app.ts', marker: 'studio:list', reason: '內容已存在' }]);
  assert.deepEqual(plan.manual, [{ path: 'src/missing.ts', marker: 'studio:x', text: 'x', reason: '找不到目標檔案' }]);
  assert.equal(plan.edits.length, 1);
  assert.equal(plan.edits[0].before, existing.get('src/app.ts'));
  assert.ok(plan.edits[0].after.includes("import { CustomerOrders } from './customer-orders/customer-orders.controller';\n// studio:imports"));
  assert.deepEqual(plan.next, ['命名空間 MyApp']);
});

test('渲染後的路徑必須在專案內且不在 .studio/，同目標重複是範本錯誤', () => {
  assert.ok(isSafeTarget('src/a.ts'));
  for (const path of ['/etc/x', '../x', 'a/../../x', 'a//b', '.studio/x', '.Studio/x', '.STUDIO/recipes/a/recipe.json', 'C:/x', 'a\\b', './a', '.git/hooks/pre-commit', '.GIT/config', '.Git']) assert.equal(isSafeTarget(path), false, path);
  const escaping = { ...recipe, params: { dir: { type: 'string', default: '..', description: '目錄' } }, files: [{ template: 'test.ts.tpl', target: '{{param.dir}}/x.ts' }, { template: 'test.ts.tpl', target: 'same.ts' }, { template: 'test.ts.tpl', target: 'same.ts' }], inserts: [], next: [] };
  const value = loadRecipe({ id: 'api-module', files: new Map([...files, ['recipe.json', JSON.stringify(escaping)]]), conventions }).value!;
  const result = planRecipe({ loaded: value, names, params: { dir: '..' }, project, exists: () => false, readText: () => null });
  assert.equal(result.value, null);
  assert.deepEqual(result.errors.map(error => error.path), ['recipe.json:files[0].target', 'recipe.json:files[2].target']);
});

test('同目標只差大小寫也視為重複（大小寫不分的檔案系統）', () => {
  const dup = { ...recipe, params: {}, files: [{ template: 'test.ts.tpl', target: 'A.ts' }, { template: 'test.ts.tpl', target: 'a.ts' }], inserts: [], next: [] };
  const value = loadRecipe({ id: 'api-module', files: new Map([...files, ['recipe.json', JSON.stringify(dup)]]), conventions }).value!;
  const result = planRecipe({ loaded: value, names, params: {}, project, exists: () => false, readText: () => null });
  assert.equal(result.value, null);
  assert.deepEqual(result.errors.map(error => error.path), ['recipe.json:files[1].target']);
});

test('只差大小寫的插入目標合併為同一個檔案的一筆變更，寫法沿用第一次出現的', () => {
  const same = { ...recipe, params: {}, files: [{ template: 'test.ts.tpl', target: 'a.ts' }], next: [], inserts: [
    { target: 'src/App.ts', marker: 'studio:imports', text: 'import a;' },
    { target: 'src/app.ts', marker: 'studio:list', text: 'a,' },
  ] };
  const value = loadRecipe({ id: 'api-module', files: new Map([...files, ['recipe.json', JSON.stringify(same)]]), conventions }).value!;
  const original = '// studio:imports\n// studio:list\n';
  const result = planRecipe({ loaded: value, names, params: {}, project, exists: () => false, readText: path => (path.toLowerCase() === 'src/app.ts' ? original : null) });
  assert.deepEqual(result.errors, []);
  const plan = result.value!;
  assert.equal(plan.edits.length, 1);
  assert.equal(plan.edits[0].path, 'src/App.ts');
  assert.equal(plan.edits[0].after, 'import a;\n// studio:imports\na,\n// studio:list\n');
  assert.deepEqual(plan.inserts.map(item => item.path), ['src/App.ts', 'src/App.ts']);
});

test('新增檔案與插入內容一律使用 LF，即使範本以 CRLF 儲存', () => {
  const crlf = { ...recipe, params: {}, files: [{ template: 'test.ts.tpl', target: 'a.ts' }], next: [], inserts: [{ target: 'src/app.ts', marker: 'studio:imports', text: 'one;\r\ntwo;' }] };
  const value = loadRecipe({ id: 'api-module', files: new Map([...files, ['test.ts.tpl', '// a\r\n// {{name.kebab}}\r\n'], ['recipe.json', JSON.stringify(crlf)]]), conventions }).value!;
  const result = planRecipe({ loaded: value, names, params: {}, project, exists: () => false, readText: () => '// studio:imports\n' });
  const plan = result.value!;
  assert.equal(plan.create[0].text, '// a\n// customer-orders\n');
  assert.equal(plan.inserts[0].text, 'one;\ntwo;');
  assert.ok(!plan.edits[0].after.includes('\r'));
});

/** @file 驗證範本 recipe.json、規範 variables 與 lock recipes 的格式：合法範例補上預設值，錯誤附 JSON 路徑。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConventions, parseLock, parseRecipe } from '../packages/studio-kit/src/validation';

/** 最小合法範本，各測試在此基礎上加入錯誤。 */
const recipe = {
  schemaVersion: 1,
  id: 'api-module',
  name: 'API 模組',
  description: '建立模組並註冊',
  files: [{ template: 'controller.ts.tpl', target: 'src/{{name.kebab}}.controller.ts' }],
};
/** 以 JSON 字串解析，模擬讀取 recipe.json。 @param value 範本內容。 @returns 解析結果。 */
const parse = (value: unknown) => parseRecipe(JSON.stringify(value));

test('合法範本補上預設值，三種參數型別都可解析', () => {
  const { value, errors } = parse({
    ...recipe,
    params: {
      route: { type: 'string', default: '{{name.kebab}}', pattern: '^[a-z-]+$', description: '路由' },
      kind: { type: 'enum', values: ['read', 'crud'], default: 'read', description: '種類' },
      withTests: { type: 'boolean', default: true, description: '產生測試' },
    },
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(value?.inserts, []);
  assert.deepEqual(value?.next, []);
  assert.equal(value?.params.kind.type, 'enum');
});

test('enum 預設值不在選項、保留字參數、標記格式錯誤、when 格式錯誤都附 JSON 路徑', () => {
  const { value, errors } = parse({
    ...recipe,
    params: {
      kind: { type: 'enum', values: ['read'], default: 'crud', description: '種類' },
      json: { type: 'boolean', default: true, description: '保留字' },
    },
    files: [{ template: 'a.tpl', target: 'src/a.ts', when: 'with tests' }],
    inserts: [{ target: 'src/app.ts', marker: 'module-list', text: 'x' }],
  });
  assert.equal(value, null);
  const paths = errors.map(error => error.path);
  assert.ok(paths.includes('recipe.json:files[0].when'), paths.join());
  assert.ok(paths.includes('recipe.json:inserts[0].marker'), paths.join());
  const relations = parse({
    ...recipe,
    params: {
      kind: { type: 'enum', values: ['read'], default: 'crud', description: '種類' },
      json: { type: 'boolean', default: true, description: '保留字' },
    },
  }).errors.map(error => error.path);
  assert.deepEqual(relations, ['recipe.json:params.kind.default', 'recipe.json:params.json']);
});

test('未知 schemaVersion 提示需要較新版工具；JSON 錯誤指向根節點；缺欄位會列出', () => {
  assert.match(parse({ ...recipe, schemaVersion: 2 }).errors[0].message, /較新版 studio/);
  assert.deepEqual(parseRecipe('{').errors, [{ path: 'recipe.json:(根)', message: 'recipe.json 不是合法的 JSON' }]);
  const missing = parse({ schemaVersion: 1, id: 'x' }).errors.map(error => error.path);
  assert.ok(missing.includes('recipe.json:files') && missing.includes('recipe.json:name'), missing.join());
});

test('規範 variables：合法值通過，name 為保留字，鍵名與換行受限', () => {
  const base = { schemaVersion: 1, name: 'demo', version: '1.0.0' };
  assert.deepEqual(parseConventions(JSON.stringify({ ...base, variables: { rootNamespace: 'MyApp' } })).value?.variables, { rootNamespace: 'MyApp' });
  assert.deepEqual(parseConventions(JSON.stringify(base)).value?.variables, {});
  assert.deepEqual(parseConventions(JSON.stringify({ ...base, variables: { name: 'x' } })).errors.map(error => error.path), ['variables.name']);
  assert.ok(parseConventions(JSON.stringify({ ...base, variables: { Bad: 'x' } })).errors.length > 0);
  assert.ok(parseConventions(JSON.stringify({ ...base, variables: { ok: 'a\nb' } })).errors.length > 0);
});

test('lock 沒有 recipes 欄位時視為空物件', () => {
  const hash = 'a'.repeat(64);
  const { value } = parseLock(JSON.stringify({ schemaVersion: 1, tool: '1.0.0', lockedAt: '2026-11-20T00:00:00.000Z', conventions: hash }));
  assert.deepEqual(value?.recipes, {});
});

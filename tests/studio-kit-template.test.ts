/** @file 驗證佔位符替換、其他 {{ }} 原樣保留、佔位符掃描與 when 條件。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameVariants } from '../packages/studio-kit/src/names';
import { evaluateWhen, parseWhen, placeholdersIn, renderTemplate, type TemplateValues } from '../packages/studio-kit/src/template';

/** 測試用的佔位符值。 */
const values: TemplateValues = {
  name: nameVariants('customer-orders')!,
  params: { route: 'orders', withTests: true, kind: 'crud' },
  project: { name: 'demo', rootNamespace: 'MyApp' },
};

test('替換三種佔位符，Vue／Angular 的 {{ }} 與相近寫法原樣保留', () => {
  const text = 'class {{name.pascal}} {} // {{param.route}} {{param.withTests}} {{project.rootNamespace}} {{project.name}}\n<p>{{ count }}</p> {{other.thing}} {{name}} {{ name.kebab }}';
  assert.equal(
    renderTemplate({ text, values }),
    'class CustomerOrders {} // orders true MyApp demo\n<p>{{ count }}</p> {{other.thing}} {{name}} {{ name.kebab }}',
  );
});

test('引用未知的名稱寫法、參數或變數時拋出錯誤', () => {
  assert.throws(() => renderTemplate({ text: '{{param.missing}}', values }), /未知的佔位符 \{\{param\.missing\}\}/);
  assert.throws(() => renderTemplate({ text: '{{project.missing}}', values }), /未知的佔位符/);
});

test('掃描佔位符並去除重複', () => {
  assert.deepEqual(placeholdersIn('{{name.kebab}} {{param.route}} {{name.kebab}} {{ x }}'), [
    { scope: 'name', key: 'kebab', text: '{{name.kebab}}' },
    { scope: 'param', key: 'route', text: '{{param.route}}' },
  ]);
});

test('三種 when 寫法', () => {
  assert.deepEqual(parseWhen('withTests'), { kind: 'flag', param: 'withTests', negate: false });
  assert.deepEqual(parseWhen('!withTests'), { kind: 'flag', param: 'withTests', negate: true });
  assert.deepEqual(parseWhen('kind=crud'), { kind: 'equals', param: 'kind', value: 'crud' });
  assert.equal(evaluateWhen({ when: undefined, params: {} }), true);
  assert.equal(evaluateWhen({ when: 'withTests', params: { withTests: true } }), true);
  assert.equal(evaluateWhen({ when: '!withTests', params: { withTests: true } }), false);
  assert.equal(evaluateWhen({ when: 'kind=crud', params: { kind: 'crud' } }), true);
  assert.equal(evaluateWhen({ when: 'kind=crud', params: { kind: 'read' } }), false);
});

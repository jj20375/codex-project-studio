/** @file 驗證 {{name.kebab}} 業務規則的回傳內容。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { {{name.pascal}}Service } from '../apps/api/src/modules/{{name.kebab}}/{{name.kebab}}.service';

test('{{name.kebab}} 回報可用狀態', () => {
  assert.deepEqual(new {{name.pascal}}Service().status(), { feature: '{{name.kebab}}', ready: true });
});

/** @file 檢查能力目錄的一致性，以及相依、互斥、範本覆寫與取消影響的解析結果。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalog, capabilitiesById, defaultSelection, effectiveCatalog, levelProblems, resolveSelection } from '../apps/api/src/capability-catalog';
import { dependentsOf } from '../apps/web/src/components/capabilitySelection';

test('目錄的代號唯一，依賴與互斥都指向存在的項目且互斥為雙向', () => {
  const ids = catalog.map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const item of catalog) {
    for (const id of [...item.requires, ...item.conflicts]) assert.ok(ids.includes(id), `${item.id} 指向不存在的 ${id}`);
    for (const id of item.requires) assert.ok(ids.indexOf(id) < ids.indexOf(item.id), `${id} 應排在 ${item.id} 之前`);
    for (const id of item.conflicts) assert.ok(catalog.find(row => row.id === id)?.conflicts.includes(item.id), `${item.id} 與 ${id} 的互斥應雙向宣告`);
    assert.ok(item.rules.length > 0 && item.verification.length > 0, `${item.id} 需有規範與驗證`);
  }
});
test('必要規範一律啟用，勾選權限會連帶加入登入與稽核並說明原因', () => {
  const result = resolveSelection({ selected: ['permissions'] });
  for (const id of ['naming-zh', 'semantic-comments', 'layering-contracts', 'reusable-ui', 'auth-login', 'audit-log', 'permissions']) assert.ok(result.capabilities.includes(id), id);
  assert.deepEqual(result.added.find(entry => entry.id === 'audit-log'), { id: 'audit-log', requiredBy: 'permissions' });
  assert.deepEqual([result.conflicts, result.unavailable], [[], []]);
});
test('間接依賴逐層展開，結果依目錄順序排列', () => {
  const result = resolveSelection({ selected: ['chunked-upload'] });
  assert.deepEqual(result.capabilities.filter(id => !['naming-zh', 'semantic-comments', 'layering-contracts', 'reusable-ui'].includes(id)), ['auth-login', 'audit-log', 'permissions', 'controlled-files', 'chunked-upload']);
});
test('入口拓撲互斥只回報一次；多站可與離線交付並存', () => {
  assert.deepEqual(resolveSelection({ selected: ['topology-single', 'topology-multisite'] }).conflicts, [{ id: 'topology-single', with: 'topology-multisite' }]);
  assert.deepEqual(resolveSelection({ selected: ['topology-multisite', 'offline-delivery'] }).conflicts, []);
});
test('不在目錄或範本不提供的項目，以及依賴被關閉的項目都回報為未提供', () => {
  assert.deepEqual(resolveSelection({ selected: ['no-such'] }).unavailable, ['no-such']);
  assert.deepEqual(resolveSelection({ selected: ['notifications'], levels: { notifications: 'off' } }).unavailable, ['notifications']);
  assert.deepEqual(resolveSelection({ selected: ['permissions'], levels: { 'audit-log': 'off' } }).unavailable, ['permissions']);
});
test('範本覆寫影響預設勾選，但不能降級共同必要規範', () => {
  assert.deepEqual(defaultSelection().filter(id => catalog.find(item => item.id === id)?.group !== 'rules'), ['auth-login', 'permissions', 'topology-single']);
  const levels = { 'auth-login': 'off', permissions: 'off', 'public-site': 'required', 'semantic-comments': 'off' } as const;
  assert.ok(effectiveCatalog(levels).some(item => item.id === 'semantic-comments' && item.level === 'required'));
  assert.ok(resolveSelection({ selected: [], levels }).capabilities.includes('public-site'));
  assert.match(levelProblems(levels).join(), /完整語意註解.*不能調整/);
  assert.deepEqual(levelProblems({ permissions: 'optional' }), []);
  assert.match(levelProblems({ unknown: 'off' }).join(), /找不到能力/);
  assert.match(levelProblems({ permissions: 'required', 'audit-log': 'off' }).join(), /稽核紀錄.*不提供/);
});
test('快照代號可還原為目錄項目，已移除的代號被略過', () => {
  assert.deepEqual(capabilitiesById(['permissions', 'removed', 'naming-zh']).map(item => item.id), ['naming-zh', 'permissions']);
});
test('取消登入時列出所有直接與間接依賴它的已啟用能力', () => {
  const active = resolveSelection({ selected: ['controlled-files', 'public-site'] }).capabilities;
  assert.deepEqual(dependentsOf({ items: catalog, active, id: 'auth-login' }), ['audit-log', 'permissions', 'controlled-files']);
  assert.deepEqual(dependentsOf({ items: catalog, active, id: 'public-site' }), []);
});

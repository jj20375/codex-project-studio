/** @file 檢查範本、建立聊天與匯出輸入的伺服器端驗證。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionInput, exportInput, parse, resolveInput, sessionInput, templateInput } from '../apps/api/src/validation';

test('建立聊天可帶範本，更新聊天不接受範本欄位', () => {
  const templateId = '7b3a75a4-0787-48c1-821b-61729c7e2238';
  assert.equal(parse({ schema: createSessionInput, value: { title: 'a', model: 'm', effort: 'medium', templateId } }).templateId, templateId);
  assert.throws(() => parse({ schema: sessionInput, value: { title: 'a', model: 'm', effort: 'medium', templateId } }));
  assert.throws(() => parse({ schema: createSessionInput, value: { title: 'a', model: 'm', effort: 'medium', templateId: '../x' } }));
});
test('建立聊天可帶存放位置，名稱規則與匯出相同且不接受多餘欄位', () => {
  const base = { title: 'a', model: 'm', effort: 'medium', templateId: '7b3a75a4-0787-48c1-821b-61729c7e2238' };
  assert.deepEqual(parse({ schema: createSessionInput, value: { ...base, destination: { parent: '/Users/me/projects', name: 'my-app' } } }).destination, { parent: '/Users/me/projects', name: 'my-app' });
  assert.throws(() => parse({ schema: createSessionInput, value: { ...base, destination: { parent: '/Users/me/projects', name: 'My App' } } }));
  assert.throws(() => parse({ schema: createSessionInput, value: { ...base, destination: { parent: '/x', name: 'ok', extra: 1 } } }));
});
test('範本排除樣式只允許範本內相對路徑，預設值完整', () => {
  const value = parse({ schema: templateInput, value: { name: '範本', path: '/tmp/t' } });
  assert.deepEqual({ description: value.description, excludes: value.excludes }, { description: '', excludes: [] });
  for (const pattern of ['/etc/**', '../x', 'a\\b']) assert.throws(() => parse({ schema: templateInput, value: { name: '範本', path: '/tmp/t', excludes: [pattern] } }), /相對路徑/);
});
test('匯出資料夾名稱與主機服務規則一致', () => {
  assert.equal(parse({ schema: exportInput, value: { parent: '/tmp', name: 'my-app.v2' } }).name, 'my-app.v2');
  for (const name of ['My App', '-x', '../x', '']) assert.throws(() => parse({ schema: exportInput, value: { parent: '/tmp', name } }));
});
test('能力勾選與範本能力設定只接受合法代號與設定值', () => {
  const base = { title: 'a', model: 'm', effort: 'medium', templateId: '7b3a75a4-0787-48c1-821b-61729c7e2238' };
  assert.deepEqual(parse({ schema: createSessionInput, value: { ...base, capabilities: ['permissions'] } }).capabilities, ['permissions']);
  for (const capabilities of [['Permissions'], ['../x'], ['a', 'a'], 'permissions']) assert.throws(() => parse({ schema: createSessionInput, value: { ...base, capabilities } }));
  assert.throws(() => parse({ schema: sessionInput, value: { title: 'a', model: 'm', effort: 'medium', capabilities: [] } }));
  assert.deepEqual(parse({ schema: templateInput, value: { name: '範本', path: '/tmp/t' } }).capabilities, {});
  assert.deepEqual(parse({ schema: templateInput, value: { name: '範本', path: '/tmp/t', capabilities: { permissions: 'off' } } }).capabilities, { permissions: 'off' });
  assert.throws(() => parse({ schema: templateInput, value: { name: '範本', path: '/tmp/t', capabilities: { permissions: 'always' } } }));
  assert.throws(() => parse({ schema: resolveInput, value: { selected: ['ok'], extra: 1 } }));
});

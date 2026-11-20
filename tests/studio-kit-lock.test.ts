/** @file 驗證 lock 與固定檔：LF 正規化雜湊、尚未 lock、規範被修改、固定檔缺少或被修改。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFixed, checkLock, createLock, hashText } from '../packages/studio-kit/src/lock';
import { parseLock } from '../packages/studio-kit/src/validation';

const conventionsText = '{"schemaVersion":1,"name":"demo","version":"1.0.0"}\n';

test('雜湊前把 CRLF 正規化為 LF', () => {
  assert.equal(hashText('a\r\nb\r\n'), hashText('a\nb\n'));
  assert.notEqual(hashText('a\nb'), hashText('a\nc'));
});

test('產生的 lock 通過格式驗證，固定檔依路徑排序', () => {
  const lock = createLock({ conventionsText, fixedTexts: { 'b.txt': 'b', '.editorconfig': 'root = true\n' }, tool: '1.0.0', now: new Date('2026-11-19T00:00:00.000Z') });
  assert.deepEqual(Object.keys(lock.fixed), ['.editorconfig', 'b.txt']);
  assert.equal(lock.lockedAt, '2026-11-19T00:00:00.000Z');
  assert.deepEqual(parseLock(JSON.stringify(lock)).errors, []);
});

test('尚未 lock 與規範被修改分別回報', () => {
  assert.deepEqual(checkLock({ conventionsText, lock: null }).map(finding => [finding.rule, finding.path]), [['lock', '.studio/lock.json']]);
  const lock = createLock({ conventionsText, fixedTexts: {}, tool: '1.0.0', now: new Date(0) });
  assert.deepEqual(checkLock({ conventionsText: conventionsText.replace(/\n/g, '\r\n'), lock }), []);
  const changed = checkLock({ conventionsText: conventionsText.replace('1.0.0', '1.0.1'), lock });
  assert.deepEqual(changed.map(finding => [finding.rule, finding.path]), [['lock', '.studio/conventions.json']]);
  assert.match(changed[0].message, /負責人確認後重新執行 studio lock/);
});

test('固定檔缺少或修改時回報；換行差異不算修改；尚未 lock 時只回報缺少', () => {
  const lock = createLock({ conventionsText, fixedTexts: { '.editorconfig': 'root = true\n', '.prettierrc': '{}\n' }, tool: '1.0.0', now: new Date(0) });
  const files: Record<string, string> = { '.editorconfig': 'root = true\r\n', '.prettierrc': '{"semi":false}\n' };
  const fixed = ['.editorconfig', '.prettierrc', 'missing.txt'];
  const findings = checkFixed({ fixed, lock, files: new Set(Object.keys(files)), text: path => files[path] });
  assert.deepEqual(findings.map(finding => [finding.path, finding.message]), [
    ['.prettierrc', '固定檔不可修改；需要調整時請由負責人更新後重新執行 studio lock'],
    ['missing.txt', '缺少固定檔'],
  ]);
  const unlocked = checkFixed({ fixed, lock: null, files: new Set(Object.keys(files)), text: path => files[path] });
  assert.deepEqual(unlocked.map(finding => finding.path), ['missing.txt']);
});

test('範本檔納入 lock：新增、刪除、修改都回報，換行差異不算修改', () => {
  const recipeTexts = { '.studio/recipes/a/recipe.json': '{}\n', '.studio/recipes/a/x.tpl': 'x\n' };
  const lock = createLock({ conventionsText, fixedTexts: {}, recipeTexts, tool: '1.0.0', now: new Date(0) });
  assert.deepEqual(Object.keys(lock.recipes), ['.studio/recipes/a/recipe.json', '.studio/recipes/a/x.tpl']);
  assert.deepEqual(parseLock(JSON.stringify(lock)).errors, []);
  assert.deepEqual(checkLock({ conventionsText, lock, recipes: new Map([['.studio/recipes/a/recipe.json', '{}\r\n'], ['.studio/recipes/a/x.tpl', 'x\n']]) }), []);
  const changed = checkLock({ conventionsText, lock, recipes: new Map([['.studio/recipes/a/recipe.json', '{}\n'], ['.studio/recipes/a/y.tpl', 'y\n']]) });
  assert.deepEqual(changed.map(finding => [finding.rule, finding.path]), [['lock', '.studio/recipes/a/x.tpl'], ['lock', '.studio/recipes/a/y.tpl']]);
  assert.match(changed[0].message, /範本已修改/);
});

test('舊 lock 沒有範本紀錄、專案也沒有範本時不回報', () => {
  const lock = createLock({ conventionsText, fixedTexts: {}, tool: '1.0.0', now: new Date(0) });
  assert.deepEqual(lock.recipes, {});
  assert.deepEqual(checkLock({ conventionsText, lock }), []);
});

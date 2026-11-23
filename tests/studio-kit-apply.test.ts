/** @file 驗證變更清單寫入：新增、修改與刪除、寫入前檢查（符號連結、內容已變）、中途失敗全部還原。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { applyPlan } from '../packages/studio-kit/src/apply';

/** 測試結束時刪除的暫存資料夾。 */
const temps: string[] = [];
after(async () => { await Promise.all(temps.map(path => rm(path, { recursive: true, force: true }))); });

/** 建立含 src/app.ts 的暫存專案。 @returns 專案根目錄。 */
async function project() {
  const root = await mkdtemp(join(tmpdir(), 'studio-apply-'));
  temps.push(root);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/app.ts'), 'before\n');
  return root;
}

test('新增檔案（含新資料夾）並修改既有檔案', async () => {
  const root = await project();
  const result = applyPlan({ root, plan: { create: [{ path: 'src/orders/orders.ts', text: 'new\n' }], edits: [{ path: 'src/app.ts', before: 'before\n', after: 'after\n' }] } });
  assert.deepEqual(result, { ok: true });
  assert.equal(readFileSync(join(root, 'src/orders/orders.ts'), 'utf8'), 'new\n');
  assert.equal(readFileSync(join(root, 'src/app.ts'), 'utf8'), 'after\n');
});

test('路徑經過符號連結或要修改的檔案已變更時，不寫入任何檔案', async () => {
  const root = await project();
  const outside = await mkdtemp(join(tmpdir(), 'studio-outside-'));
  temps.push(outside);
  symlinkSync(outside, join(root, 'linked'), 'dir');
  const viaLink = applyPlan({ root, plan: { create: [{ path: 'src/ok.ts', text: 'x' }, { path: 'linked/x.ts', text: 'x' }], edits: [] } });
  assert.equal(viaLink.ok, false);
  assert.match(viaLink.ok ? '' : viaLink.message, /符號連結/);
  assert.equal(existsSync(join(root, 'src/ok.ts')), false);
  assert.equal(existsSync(join(outside, 'x.ts')), false);
  const stale = applyPlan({ root, plan: { create: [{ path: 'src/ok.ts', text: 'x' }], edits: [{ path: 'src/app.ts', before: 'other\n', after: 'after\n' }] } });
  assert.equal(stale.ok, false);
  assert.match(stale.ok ? '' : stale.message, /已被修改/);
  assert.equal(existsSync(join(root, 'src/ok.ts')), false);
});

test('寫入中途失敗時刪除新建檔案與資料夾、還原修改過的檔案', async context => {
  if (process.getuid?.() === 0) return context.skip('root 不受檔案權限限制');
  const root = await project();
  writeFileSync(join(root, 'src/readonly.ts'), 'locked\n');
  chmodSync(join(root, 'src/readonly.ts'), 0o444);
  const result = applyPlan({ root, plan: {
    create: [{ path: 'src/orders/orders.ts', text: 'new\n' }],
    edits: [{ path: 'src/app.ts', before: 'before\n', after: 'after\n' }, { path: 'src/readonly.ts', before: 'locked\n', after: 'changed\n' }],
  } });
  chmodSync(join(root, 'src/readonly.ts'), 0o644);
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.message, /已還原/);
  assert.equal(existsSync(join(root, 'src/orders')), false);
  assert.equal(readFileSync(join(root, 'src/app.ts'), 'utf8'), 'before\n');
  assert.equal(readFileSync(join(root, 'src/readonly.ts'), 'utf8'), 'locked\n');
});

test('新增目標已存在時不覆蓋也不刪除該檔案，並還原其他新建內容', async () => {
  const root = await project();
  writeFileSync(join(root, 'src/exists.ts'), 'mine\n');
  const result = applyPlan({ root, plan: {
    create: [{ path: 'fresh/a.ts', text: 'a\n' }, { path: 'src/exists.ts', text: 'new\n' }],
    edits: [],
  } });
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.message, /已還原/);
  assert.equal(readFileSync(join(root, 'src/exists.ts'), 'utf8'), 'mine\n');
  assert.equal(existsSync(join(root, 'fresh')), false);
});

test('要修改的檔案無法讀取時回傳失敗而不拋出例外，也不寫入任何檔案', async context => {
  if (process.getuid?.() === 0) return context.skip('root 不受檔案權限限制');
  const root = await project();
  writeFileSync(join(root, 'src/secret.ts'), 'hidden\n');
  chmodSync(join(root, 'src/secret.ts'), 0o000);
  let result;
  try {
    result = applyPlan({ root, plan: {
      create: [{ path: 'src/ok.ts', text: 'x' }],
      edits: [{ path: 'src/secret.ts', before: 'hidden\n', after: 'changed\n' }],
    } });
  } finally {
    chmodSync(join(root, 'src/secret.ts'), 0o644);
  }
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.message, /無法讀取/);
  assert.equal(existsSync(join(root, 'src/ok.ts')), false);
  assert.equal(readFileSync(join(root, 'src/secret.ts'), 'utf8'), 'hidden\n');
});

test('刪除檔案，新增與修改照常', async () => {
  const root = await project();
  mkdirSync(join(root, 'a'));
  writeFileSync(join(root, 'a/x.txt'), 'x');
  const result = applyPlan({ root, plan: {
    create: [{ path: 'src/new.ts', text: 'new\n' }],
    edits: [{ path: 'src/app.ts', before: 'before\n', after: 'after\n' }],
    remove: [{ path: 'a/x.txt', before: 'x' }],
  } });
  assert.deepEqual(result, { ok: true });
  assert.equal(existsSync(join(root, 'a/x.txt')), false);
  assert.equal(readFileSync(join(root, 'src/new.ts'), 'utf8'), 'new\n');
  assert.equal(readFileSync(join(root, 'src/app.ts'), 'utf8'), 'after\n');
});

test('刪除前檢查失敗時不寫入任何檔案', async () => {
  const root = await project();
  mkdirSync(join(root, 'a'));
  writeFileSync(join(root, 'a/x.txt'), 'x');
  mkdirSync(join(root, 'a/dir'));
  const outside = await mkdtemp(join(tmpdir(), 'studio-outside-'));
  temps.push(outside);
  writeFileSync(join(outside, 'y.txt'), 'y');
  symlinkSync(outside, join(root, 'linked'), 'dir');
  const cases: Array<{ remove: { path: string; before: string }; pattern: RegExp }> = [
    { remove: { path: 'a/gone.txt', before: 'x' }, pattern: /要刪除的檔案已不存在，未寫入任何檔案：a\/gone\.txt/ },
    { remove: { path: 'a/x.txt', before: 'other' }, pattern: /檔案在產生清單後已被修改，未寫入任何檔案：a\/x\.txt/ },
    { remove: { path: 'a/dir', before: '' }, pattern: /要刪除的檔案不是一般檔案，未寫入任何檔案：a\/dir/ },
    { remove: { path: 'linked/y.txt', before: 'y' }, pattern: /路徑經過符號連結或非資料夾，未寫入任何檔案：linked\/y\.txt/ },
  ];
  for (const { remove, pattern } of cases) {
    const result = applyPlan({ root, plan: {
      create: [{ path: 'src/new.ts', text: 'new\n' }],
      edits: [{ path: 'src/app.ts', before: 'before\n', after: 'after\n' }],
      remove: [remove],
    } });
    assert.equal(result.ok, false);
    assert.match(result.ok ? '' : result.message, pattern);
    assert.equal(existsSync(join(root, 'src/new.ts')), false);
    assert.equal(readFileSync(join(root, 'src/app.ts'), 'utf8'), 'before\n');
    assert.equal(readFileSync(join(root, 'a/x.txt'), 'utf8'), 'x');
  }
  assert.equal(readFileSync(join(outside, 'y.txt'), 'utf8'), 'y');
});

test('刪除時失敗會還原先前的新增與修改', async context => {
  if (process.getuid?.() === 0 || process.platform === 'win32') return context.skip('root 或 Windows 不適用資料夾權限');
  const root = await project();
  mkdirSync(join(root, 'locked'));
  writeFileSync(join(root, 'locked/x.txt'), 'x');
  chmodSync(join(root, 'locked'), 0o555);
  let result;
  try {
    result = applyPlan({ root, plan: {
      create: [{ path: 'fresh/new.ts', text: 'new\n' }],
      edits: [{ path: 'src/app.ts', before: 'before\n', after: 'after\n' }],
      remove: [{ path: 'locked/x.txt', before: 'x' }],
    } });
  } finally {
    chmodSync(join(root, 'locked'), 0o755);
  }
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.message, /已還原本次所有變更/);
  assert.equal(existsSync(join(root, 'fresh')), false);
  assert.equal(readFileSync(join(root, 'src/app.ts'), 'utf8'), 'before\n');
  assert.equal(readFileSync(join(root, 'locked/x.txt'), 'utf8'), 'x');
});

test('第二個刪除失敗時，已刪除的檔案以原內容與權限重建', async context => {
  const root = await project();
  mkdirSync(join(root, 'a'));
  writeFileSync(join(root, 'a/first.sh'), '#!/bin/sh\n');
  chmodSync(join(root, 'a/first.sh'), 0o755);
  writeFileSync(join(root, 'a/second.txt'), 'second');
  const original = fs.rmSync;
  let calls = 0;
  context.mock.method(fs, 'rmSync', (...args: Parameters<typeof original>) => {
    calls += 1;
    if (calls === 2) throw new Error('模擬刪除失敗');
    return original(...args);
  });
  const result = applyPlan({ root, plan: {
    create: [{ path: 'fresh/new.ts', text: 'new\n' }],
    edits: [],
    remove: [{ path: 'a/first.sh', before: '#!/bin/sh\n' }, { path: 'a/second.txt', before: 'second' }],
  } });
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.message, /已還原本次所有變更/);
  assert.equal(readFileSync(join(root, 'a/first.sh'), 'utf8'), '#!/bin/sh\n');
  if (process.platform !== 'win32') assert.equal(statSync(join(root, 'a/first.sh')).mode & 0o777, 0o755);
  assert.equal(readFileSync(join(root, 'a/second.txt'), 'utf8'), 'second');
  assert.equal(existsSync(join(root, 'fresh')), false);
});

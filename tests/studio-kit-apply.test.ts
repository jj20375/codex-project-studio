/** @file 驗證變更清單寫入：新增與修改、寫入前檢查（符號連結、內容已變）、中途失敗全部還原。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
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

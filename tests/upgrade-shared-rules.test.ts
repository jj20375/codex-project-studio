/** @file 驗證刻意重複實作的升級規則在各處行為一致：升級來源路徑白名單（API 與 runner）、固定檔路徑（API、runner、studio-kit）、版本比較（API、前端、studio-kit）、來源內容雜湊（runner 與 studio-kit）；任何一份改動而其他沒改，這裡就會失敗。 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { compareVersions as webCompare } from '../apps/web/src/components/upgradeView';
import { expectedSourceDigest, isFixedUpgradePath as runnerAllowsFixed, isUpgradeSourcePath as runnerAllows } from '../apps/runner/src/project-upgrade';
import { compareVersions as kitCompare } from '../packages/studio-kit/src/upgrade';
import { isFixedSourcePath, readUpgradeSource, sourceDigest } from '../packages/studio-kit/src/upgrade-source';

/** 需要 API 的環境設定才能載入（config 在載入時一次解析）。 */
let apiBlueprints: typeof import('../apps/api/src/project-blueprints');
/** 暫存資料夾。 */
let temp = '';

before(async () => {
  temp = await mkdtemp(join(tmpdir(), 'upgrade-shared-'));
  for (const [key, value] of Object.entries({
    DB_PASSWORD: 'test', ADMIN_PASSWORD: 'test-password', SESSION_SECRET: 's'.repeat(32),
    RUNNER_SECRET: 'r'.repeat(32), LOCAL_FILES_SECRET: 'l'.repeat(32), DATA_DIR: join(temp, 'api'), WORKSPACE_DIR: temp,
  })) process.env[key] ??= value;
  apiBlueprints = await import('../apps/api/src/project-blueprints');
});
after(async () => { await rm(temp, { recursive: true, force: true }); });

/** 路徑案例：允許與拒絕的升級來源路徑。 */
const pathCases: string[] = [
  '.studio/conventions.json', '.studio/recipes/', '.studio/recipes/a/recipe.json', '.studio/recipes/a/files/.gitignore',
  '.studio/recipes/.git/config', '.studio/recipes/A/.GitHub/x', '.studio/lock.json', '.studio/studio.mjs', '.studio/hooks/pre-commit',
  'apps/api/src/a.ts', '.git/config', '.gitignore', 'conventions.json', '.studio/conventions.json.bak', '.studio/recipesx/a.json', '',
];

test('升級來源路徑白名單：API 與 runner 對每個案例的判斷一致', () => {
  for (const path of pathCases) assert.equal(apiBlueprints.isUpgradeSourcePath(path), runnerAllows(path), `路徑 ${JSON.stringify(path)} 在 API 與 runner 的判斷不同`);
  assert.equal(runnerAllows('.studio/recipes/a/recipe.json'), true);
  assert.equal(runnerAllows('.studio/recipes/.git/config'), false);
});

/** 版本案例：兩兩比較，涵蓋各段進位與相等。 */
const versions = ['0.0.1', '1.0.0', '1.2.3', '1.10.0', '1.9.0', '2.0.0', '10.0.0', '9.9.9'];

test('版本比較：API、前端、studio-kit 對每一組版本的大小判斷一致', () => {
  /** 只看正負號，數值大小各實作可以不同。 */
  const sign = (value: number) => Math.sign(value);
  for (const left of versions) for (const right of versions) {
    const expected = sign(kitCompare(left, right));
    assert.equal(sign(apiBlueprints.compareVersions({ left, right })), expected, `API：${left} 對 ${right}`);
    assert.equal(sign(webCompare({ left, right })), expected, `前端：${left} 對 ${right}`);
  }
  assert.ok(kitCompare('1.10.0', '1.9.0') > 0, '各段以數字比較');
});

test('來源內容雜湊：runner 計算的期望值與 studio-kit 實際讀到的內容算出的完全相同', async () => {
  const files = [
    { path: '.studio/recipes/b/recipe.json', text: '{"id":"b"}\n' },
    { path: '.studio/conventions.json', text: '﻿{"name":"x","version":"1.0.0"}\r\n' },
    { path: '.studio/recipes/a/files/note.txt', text: '內容\nline2\n' },
  ];
  const dir = join(temp, 'source');
  for (const file of files) {
    await mkdir(join(dir, file.path, '..'), { recursive: true });
    await writeFile(join(dir, file.path), file.text, 'utf8');
  }
  const read = readUpgradeSource({ from: dir });
  assert.ok(read.value, JSON.stringify(read.errors));
  assert.equal(sourceDigest(read.value), expectedSourceDigest(files));
  const changed = files.map(file => (file.path === '.studio/conventions.json' ? { ...file, text: file.text.replace('\r\n', '\n') } : file));
  assert.notEqual(expectedSourceDigest(changed), expectedSourceDigest(files), '只差換行也要偵測得到');
});

/** 固定檔路徑案例：都通過 runner 的安全字元檢查，差別只在是否屬於可帶入的固定檔。 */
const fixedCases: string[] = [
  'LICENSE', 'apps/api/Api/Fixed.cs', '.claude/agents.md', '.studio/lock.json', '.Studio/hooks/pre-commit', 'AGENTS.md', 'agents.md',
  'CLAUDE.md', '.claude/settings.json', '.Claude/settings.JSON', '.gitignore', 'apps/.GitHub/x.yml',
];

test('固定檔路徑：列在 fixed 時，API、runner、studio-kit 的判斷一致；沒列在 fixed 時 API 與 runner 都拒絕', () => {
  for (const path of fixedCases) {
    const expected = isFixedSourcePath(path);
    assert.equal(apiBlueprints.isFixedUpgradePath({ path, fixed: [path] }), expected, `API：${path}`);
    assert.equal(runnerAllowsFixed({ path, fixed: [path] }), expected, `runner：${path}`);
    assert.equal(apiBlueprints.isFixedUpgradePath({ path, fixed: [] }), false);
    assert.equal(runnerAllowsFixed({ path, fixed: [] }), false);
  }
});

test('來源內容雜湊含固定檔：runner 的期望值與 studio-kit 實際讀到的相同（規範含 BOM 也能取得 fixed）', async () => {
  const files = [
    { path: '.studio/conventions.json', text: '\uFEFF{"name":"x","version":"1.0.0","fixed":["apps/Fixed.cs","LICENSE"]}\n' },
    { path: '.studio/recipes/a/recipe.json', text: '{"id":"a"}\n' },
    { path: 'apps/Fixed.cs', text: 'class Fixed {}\r\n' },
    { path: 'LICENSE', text: 'MIT\n' },
  ];
  const dir = join(temp, 'source-fixed');
  for (const file of files) {
    await mkdir(join(dir, file.path, '..'), { recursive: true });
    await writeFile(join(dir, file.path), file.text, 'utf8');
  }
  const read = readUpgradeSource({ from: dir });
  assert.ok(read.value, JSON.stringify(read.errors));
  assert.equal(read.value.fixed.size, 2);
  assert.equal(sourceDigest(read.value), expectedSourceDigest(files));
});

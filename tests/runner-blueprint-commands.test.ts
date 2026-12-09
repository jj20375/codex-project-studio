/** @file 發布前試建的完整檢查與 Codex 環境：以替身取代 Codex 沙盒，驗證執行順序、可寫入範圍與環境（含關閉設定檔監看）、缺少程式、準備指令失敗、輸出遮蔽路徑，以及 verifyBlueprint 失敗時不留下暫存資料夾。 */
import assert from 'node:assert/strict';
import { mkdtemp, readdir, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { assertChecksPassed, declaredCommands, programOf, runBlueprintCommands, sandboxEnv, type SandboxExec } from '../apps/runner/src/blueprint-commands';
import { codexEnv, sandboxFileWatchEnv } from '../apps/runner/src/codex-env';
import { verifyBlueprint } from '../apps/runner/src/project-builder';
import { SafeError } from '../apps/runner/src/studio-runner';
import { buildTestStudio, readTree } from './blueprint-test-utils';

/** 本檔專用的系統暫存資料夾：測試檔平行執行，其他檔案會檢查共用暫存資料夾內是否留下試建資料夾，彼此不可互相看到。 */
let privateTemp = '';
before(async () => {
  await buildTestStudio();
  privateTemp = await mkdtemp(join(tmpdir(), 'blueprint-commands-tmp-'));
  process.env.TMPDIR = privateTemp;
});
after(async () => { await rm(privateTemp, { recursive: true, force: true }); });

/** 一次沙盒呼叫的紀錄。 */
type Call = Parameters<SandboxExec>[0];

/** 建立替身：probe（command -v）依 missing 決定，其餘依 fail 決定結束碼。 @param input 缺少的程式與要失敗的指令片段。 @returns 替身與呼叫紀錄。 */
function fakeExec({ missing = [], fail = [], output = '' }: { missing?: string[]; fail?: string[]; output?: string } = {}) {
  const calls: Call[] = [];
  const exec: SandboxExec = async input => {
    calls.push(input);
    const script = input.command[2];
    if (script.startsWith('command -v')) return { exitCode: missing.some(name => script.includes(`'${name}'`)) ? 1 : 0, stdout: '', stderr: '' };
    return fail.some(part => script.includes(part)) ? { exitCode: 2, stdout: output, stderr: 'boom' } : { exitCode: 0, stdout: '', stderr: '' };
  };
  return { exec, calls };
}

/** 建立試建資料夾。 @returns 路徑。 */
async function root(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'blueprint-commands-'));
}

const commands = [
  { id: 'dotnet-build', name: '後端建置', run: 'dotnet build App.slnx', timeoutSeconds: 900 },
  { id: 'web-check', name: '前端檢查', run: 'npm run check --workspace apps/web' },
];

test('依序執行準備與檢查指令：只在沙盒內以 sh 執行、只可寫入試建資料夾，HOME 與套件快取都在資料夾內', async () => {
  const dir = await root();
  try {
    const { exec, calls } = fakeExec();
    const results = await runBlueprintCommands({ root: dir, setup: ['npm ci'], commands, exec });
    assert.deepEqual(results.map(result => [result.id, result.status]), [['setup-1', 'passed'], ['dotnet-build', 'passed'], ['web-check', 'passed']]);
    const real = await realpath(dir);
    const runs = calls.filter(call => !call.command[2].startsWith('command -v'));
    assert.deepEqual(runs.map(call => call.command), [['/bin/sh', '-c', 'npm ci'], ['/bin/sh', '-c', 'dotnet build App.slnx'], ['/bin/sh', '-c', 'npm run check --workspace apps/web']]);
    for (const call of calls) {
      assert.deepEqual(call.writableRoots, [real]);
      assert.equal(call.cwd, join(real, 'project'));
      for (const key of ['HOME', 'TMPDIR', 'npm_config_cache', 'NUGET_PACKAGES', 'DOTNET_CLI_HOME']) assert.ok(call.env[key].startsWith(real), key);
    }
    assert.equal(runs[1].timeoutMs <= 900_000, true);
    assert.ok((await stat(join(real, 'home/tmp'))).isDirectory());
    assertChecksPassed(results);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('缺少程式的項目標為未執行並繼續；檢查失敗回報結束碼與輸出，暫存路徑換成佔位文字', async () => {
  const dir = await root();
  try {
    const real = await realpath(dir);
    const { exec } = fakeExec({ missing: ['dotnet'], fail: ['npm run check'], output: `${real}/project/apps/web/src/App.vue: error` });
    const results = await runBlueprintCommands({ root: dir, setup: [], commands, exec });
    assert.equal(results[0].status, 'unavailable');
    assert.match(results[0].detail, /執行環境沒有 dotnet/);
    assert.equal(results[1].status, 'failed');
    assert.match(results[1].detail, /結束碼 2/);
    assert.match(results[1].detail, /<專案>\/apps\/web\/src\/App\.vue/);
    assert.ok(!results[1].detail.includes(real));
    assert.throws(() => assertChecksPassed(results), (error: unknown) => error instanceof SafeError && /前端檢查/.test(error.message));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('準備指令失敗時其餘項目不執行；沙盒錯誤視為失敗', async () => {
  const dir = await root();
  try {
    const { exec, calls } = fakeExec({ fail: ['npm ci'] });
    const results = await runBlueprintCommands({ root: dir, setup: ['npm ci'], commands, exec });
    assert.deepEqual(results.map(result => result.status), ['failed', 'skipped', 'skipped']);
    assert.match(results[1].detail, /準備指令「npm ci」失敗/);
    assert.equal(calls.filter(call => call.command[2] === 'dotnet build App.slnx').length, 0);

    const broken: SandboxExec = async input => { if (input.command[2].startsWith('command -v')) return { exitCode: 0, stdout: '', stderr: '' }; throw new Error('Codex process disconnected'); };
    const crashed = await runBlueprintCommands({ root: dir, setup: [], commands: commands.slice(0, 1), exec: broken });
    assert.equal(crashed[0].status, 'failed');
    assert.match(crashed[0].detail, /Codex process disconnected/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('declaredCommands 與 programOf：容忍 BOM 與格式錯誤；開頭不是單純程式名稱時不先檢查', () => {
  assert.deepEqual(declaredCommands('﻿{"commands":[{"id":"a","name":"A","run":"make"}]}').map(command => command.id), ['a']);
  assert.deepEqual(declaredCommands('{"commands":"x"}'), []);
  assert.deepEqual(declaredCommands('not json'), []);
  assert.equal(programOf('dotnet test --solution App.slnx'), 'dotnet');
  assert.equal(programOf('./gradlew check'), './gradlew');
  assert.equal(programOf('FOO=1 npm test'), null);
  assert.equal(programOf("'quoted' x"), null);
});

test('verifyBlueprint 完整試建：檢查失敗時以可讀錯誤拒絕且不留下暫存資料夾；未要求時不呼叫沙盒', async () => {
  const files = (await readTree({ dir: 'tests/fixtures/studio-kit/nest-recipes', exclude: ['.studio/lock.json', '.studio/studio.mjs', '.studio/hooks'] })).map(file => file.path === '.studio/conventions.json'
    ? { ...file, text: JSON.stringify({ ...JSON.parse(file.text), commands: [{ id: 'unit', name: '單元測試', run: 'npm test' }] }, null, 2) }
    : file);
  const leftovers = async () => (await readdir(tmpdir())).filter(name => name.startsWith('blueprint-verify-'));
  const before = await leftovers();
  const quiet = fakeExec();
  const plain = await verifyBlueprint({ value: { files }, exec: quiet.exec });
  assert.deepEqual(plain.checks, []);
  assert.equal(quiet.calls.length, 0);

  const passing = fakeExec();
  const full = await verifyBlueprint({ value: { files, commands: true, setup: ['npm ci'] }, exec: passing.exec });
  assert.deepEqual(full.checks.map(check => check.status), ['passed', 'passed']);

  const failing = fakeExec({ fail: ['npm test'] });
  await assert.rejects(verifyBlueprint({ value: { files, commands: true }, exec: failing.exec }), (error: unknown) => error instanceof SafeError && /藍圖試建失敗（單元測試）/.test(error.message));
  assert.deepEqual(await leftovers(), before);
});

test('Codex 任務與試建都關閉沙盒內會卡住的設定檔監看；Codex 環境不帶 runner 的秘密與其他主機變數', () => {
  const env = codexEnv({ home: '/data/codex', host: { PATH: '/usr/bin', RUNNER_SECRET: 's'.repeat(32), DB_PASSWORD: 'x', NODE_EXTRA_CA_CERTS: '/ca.pem' } });
  for (const [key, value] of Object.entries(sandboxFileWatchEnv)) {
    assert.equal(env[key], value, key);
    assert.equal(sandboxEnv('/tmp/home')[key], value, key);
  }
  assert.equal(env.DOTNET_USE_POLLING_FILE_WATCHER, '1');
  assert.equal(env.ASPNETCORE_hostBuilder__reloadConfigOnChange, 'false');
  assert.deepEqual(Object.keys(env).sort(), ['ASPNETCORE_hostBuilder__reloadConfigOnChange', 'CODEX_HOME', 'DOTNET_USE_POLLING_FILE_WATCHER', 'DOTNET_hostBuilder__reloadConfigOnChange', 'HOME', 'LANG', 'NODE_EXTRA_CA_CERTS', 'PATH']);
  assert.equal(env.HOME, '/data/codex');
});

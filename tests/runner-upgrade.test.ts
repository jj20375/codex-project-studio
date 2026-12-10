/** @file 驗證 runner/projectUpgrade：預覽與套用、指紋、冪等、被竄改專案的拒絕、來源白名單、--from 與 --allow-downgrade 的守門、惡意 .git/config 不被執行、輸出不含路徑，以及暫存來源在所有路徑都被清除；測試只操作暫存資料夾，TMPDIR 改為私有資料夾以便精確檢查殘留。 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ZodError } from 'zod';
import { createProject } from '../apps/runner/src/project-builder';
import { digestOfUpgrade, expectedSourceDigest, isFixedUpgradePath, isUpgradeSourcePath, runUpgrade, sourceUnchanged, upgradeInputSchema, type UpgradeReport } from '../apps/runner/src/project-upgrade';
import { sourceDigest } from '../packages/studio-kit/src/upgrade-source';
import { runStudio, SafeError, studioBinary, upgradeSourcePrefix } from '../apps/runner/src/studio-runner';
import { buildTestStudio, readTree, tempWorkspace, type TreeFile } from './blueprint-test-utils';

/** 範本來源資料夾。 */
const source = 'tests/fixtures/studio-kit/nest-recipes';
/** 建案時由 runner 產生、不可由藍圖提供的檔案。 */
const generated = ['.studio/lock.json', '.studio/studio.mjs', '.studio/hooks'];
/** 測試用的舊版 studio.mjs banner；不在 lock 內，用來證明升級會換成映像內的版本。 */
const oldBanner = '#!/usr/bin/env node\n// studio 0.0.1：舊版\n';

/** 測試用暫存工作區。 */
let workspace: { dir: string; cleanup: () => Promise<void> };
/** 私有的系統暫存資料夾（已 realpath）；測試期間 TMPDIR 指向這裡。 */
let tmpRoot = '';
/** 測試前的 TMPDIR，結束時還原。 */
let savedTmpdir: string | undefined;
before(async () => {
  await buildTestStudio();
  workspace = await tempWorkspace();
  // 根層級的 before 會同時執行，TMPDIR 的設定必須與資料夾建立在同一個 hook 內
  tmpRoot = await realpath(await mkdtemp(join(tmpdir(), 'upgrade-tmp-')));
  savedTmpdir = process.env.TMPDIR;
  process.env.TMPDIR = tmpRoot;
});
after(async () => {
  if (savedTmpdir === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = savedTmpdir;
  await workspace.cleanup();
  await rm(tmpRoot, { recursive: true, force: true });
});

/** 建案範本：範例專案加上 sync 設定。 @returns 檔案清單。 */
async function template(): Promise<TreeFile[]> {
  return (await readTree({ dir: source, exclude: generated })).map(file => file.path === '.studio/conventions.json'
    ? { ...file, text: JSON.stringify({ ...JSON.parse(file.text), sync: {} }, null, 2) } : file);
}

/** 以全新 session 建案，並把專案的 studio.mjs 換成假的舊版。 @returns session 識別碼與專案路徑。 */
async function create() {
  const sessionId = randomUUID();
  await createProject({ workspace: workspace.dir, value: { sessionId, files: await template() } });
  const project = join(workspace.dir, sessionId, 'project');
  await writeFile(join(project, '.studio/studio.mjs'), oldBanner);
  return { sessionId, project };
}

/** 新版升級來源：範例的 .studio，版本改為 1.1.0、說明改變，並可再修改。 @param mutate 對檔案清單的修改。 @returns 來源檔案清單。 */
async function upgradeSource({ mutate }: { mutate?: (files: TreeFile[]) => TreeFile[] } = {}): Promise<TreeFile[]> {
  const files = (await readTree({ dir: join(source, '.studio') })).map(file => {
    const path = `.studio/${file.path}`;
    if (path !== '.studio/conventions.json') return { path, text: file.text };
    return { path, text: JSON.stringify({ ...JSON.parse(file.text), version: '1.1.0', description: '新版規範', sync: {} }, null, 2) };
  });
  return mutate ? mutate(files) : files;
}

/** 私有暫存資料夾中殘留的升級來源。 @returns 項目名稱。 */
async function leftovers(): Promise<string[]> {
  return (await readdir(tmpRoot)).filter(name => name.startsWith(upgradeSourcePrefix));
}

/** 預覽或套用的簡寫。 @param input session、來源與（套用時的）指紋。 @returns 報告與指紋。 */
function upgrade({ sessionId, files, digest }: { sessionId: string; files: TreeFile[]; digest?: string }) {
  return runUpgrade({ workspace: workspace.dir, value: { sessionId, files, ...(digest ? { digest } : {}) } });
}

/** 專案的 conventions.json 內容。 @param project 專案路徑。 @returns 解析後的物件。 */
async function conventionsOf(project: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(project, '.studio/conventions.json'), 'utf8'));
}

test('預覽：回傳報告與指紋，專案不變，暫存來源已刪除', async () => {
  const { sessionId, project } = await create();
  const before = await readTree({ dir: project });
  const { report, digest } = await upgrade({ sessionId, files: await upgradeSource() });
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(report.applied, false);
  assert.ok((report.files as Array<{ path: string }>).some(file => file.path === '.studio/conventions.json'), JSON.stringify(report.files));
  assert.deepEqual(await readTree({ dir: project }), before);
  assert.equal((await conventionsOf(project)).version, '1.0.0');
  assert.deepEqual(await leftovers(), []);
});

test('套用：正確指紋寫入新版規範與映像內的 studio.mjs，檢查通過', async () => {
  const { sessionId, project } = await create();
  const files = await upgradeSource();
  const preview = await upgrade({ sessionId, files });
  const applied = await upgrade({ sessionId, files, digest: preview.digest });
  assert.equal(applied.report.applied, true, JSON.stringify(applied.report.errors));
  assert.equal((await conventionsOf(project)).version, '1.1.0');
  assert.deepEqual(await readFile(join(project, '.studio/studio.mjs')), await readFile(await studioBinary()));
  assert.equal((applied.report.check as { ok: boolean } | null)?.ok, true, JSON.stringify(applied.report.check));
  assert.deepEqual(await leftovers(), []);
});

test('指紋不符：以 stale-digest 拒絕、不寫入、暫存來源已刪除', async () => {
  const { sessionId, project } = await create();
  const before = await readTree({ dir: project });
  await assert.rejects(upgrade({ sessionId, files: await upgradeSource(), digest: 'a'.repeat(64) }), (error: unknown) => {
    assert.ok(error instanceof SafeError);
    assert.equal(error.code, 'stale-digest');
    assert.equal(error.message, '升級清單已變更，請重新預覽');
    return true;
  });
  assert.deepEqual(await readTree({ dir: project }), before);
  assert.deepEqual(await leftovers(), []);
});

test('冪等：套用後以同一來源預覽沒有檔案變更，再套用不改動檔案', async () => {
  const { sessionId, project } = await create();
  const files = await upgradeSource();
  await upgrade({ sessionId, files, digest: (await upgrade({ sessionId, files })).digest });
  const again = await upgrade({ sessionId, files });
  assert.deepEqual(again.report.files, []);
  const before = await readTree({ dir: project });
  const applied = await upgrade({ sessionId, files, digest: again.digest });
  assert.equal(applied.report.applied, true, JSON.stringify(applied.report.errors));
  assert.deepEqual(await readTree({ dir: project }), before);
});

test('專案規範被竄改：預覽回報錯誤，以其指紋套用也不寫入', async () => {
  const { sessionId, project } = await create();
  await writeFile(join(project, '.studio/conventions.json'), JSON.stringify({ ...await conventionsOf(project), description: '被竄改' }, null, 2));
  const files = await upgradeSource();
  const preview = await upgrade({ sessionId, files });
  assert.ok(preview.report.errors.length > 0, JSON.stringify(preview.report));
  assert.equal(preview.report.applied, false);
  const before = await readTree({ dir: project });
  const applied = await upgrade({ sessionId, files, digest: preview.digest });
  assert.equal(applied.report.applied, false);
  assert.deepEqual(await readTree({ dir: project }), before);
  assert.deepEqual(await leftovers(), []);
});

test('輸入白名單：只接受規範與功能範本，其餘以 ZodError 拒絕且不建立暫存資料夾', async () => {
  const { sessionId } = await create();
  const valid = await upgradeSource();
  assert.ok(upgradeInputSchema.safeParse({ sessionId, files: valid }).success);
  assert.ok(isUpgradeSourcePath('.studio/recipes/api-module/recipe.json'));
  assert.equal(isUpgradeSourcePath('.studio/recipes/'), false);
  /** 在合法來源上附加或改寫後的輸入。 */
  const bad: Array<[string, unknown]> = [
    ...['apps/x.ts', '.studio/lock.json', '.studio/studio.mjs', '.studio/hooks/pre-commit', '.STUDIO/conventions.json', '.studio/recipes/../x', '.studio/recipes/']
      .map((path): [string, unknown] => [path, { sessionId, files: [...valid, { path, text: 'x' }] }]),
    ['缺 conventions.json', { sessionId, files: valid.filter(file => file.path !== '.studio/conventions.json') }],
    ['大小寫重複', { sessionId, files: [...valid, { path: '.studio/Recipes/x/recipe.json', text: 'x' }, { path: '.studio/recipes/x/recipe.json', text: 'x' }] }],
    ['大小寫重複（規範）', { sessionId, files: [...valid, { path: '.studio/CONVENTIONS.json', text: 'x' }] }],
    ['總量過大', { sessionId, files: [...valid, { path: '.studio/recipes/big/a.tpl', text: 'x'.repeat(1024 * 1024) }] }],
    ['digest 格式錯', { sessionId, files: valid, digest: 'xyz' }],
    ['多餘欄位', { sessionId, files: valid, extra: 1 }],
    ['sessionId 錯', { sessionId: 'nope', files: valid }],
  ];
  for (const [label, value] of bad) {
    await assert.rejects(runUpgrade({ workspace: workspace.dir, value }), ZodError, label);
    assert.deepEqual(await leftovers(), [], label);
  }
});

test('digestOfUpgrade：只看變更內容，不受 applied 與 check 影響', () => {
  const base: UpgradeReport = { from: { v: 1 }, to: { v: 2 }, files: [{ path: 'a', sha256: 'x' }], rules: {}, sync: [], applied: false, errors: [] };
  assert.equal(digestOfUpgrade(base), digestOfUpgrade({ ...base, applied: true, check: { ok: true }, errors: [{ x: 1 }] }));
  assert.notEqual(digestOfUpgrade(base), digestOfUpgrade({ ...base, files: [{ path: 'a', sha256: 'y' }] }));
  assert.notEqual(digestOfUpgrade(base), digestOfUpgrade({ ...base, sync: [{ target: 'AGENTS.md' }] }));
});

test('runStudio 守門：--from 只能是 runner 自建的暫存資料夾，且 upgrade 不能降版', async () => {
  const { project } = await create();
  const base = tmpRoot;
  const valid = await mkdtemp(join(base, upgradeSourcePrefix));
  const wrongName = join(base, 'studio-upgrade-x');
  const link = join(base, 'studio-upgrade-LinkZz');
  await mkdir(wrongName);
  await symlink(valid, link);
  try {
    const rejected = ({ args, label }: { args: string[]; label: string }) => assert.rejects(runStudio({ root: project, args }), (error: unknown) => {
      assert.ok(error instanceof SafeError, label);
      assert.equal(error.message, '不允許的 studio 參數', label);
      return true;
    }, label);
    for (const [label, from] of [['專案資料夾', project], ['其他資料夾', '/tmp/other'], ['名稱不符', wrongName], ['符號連結', link], ['不存在', join(base, 'studio-upgrade-Zz9Zz9')], ['相對路徑', 'studio-upgrade-Zz9Zz9']]) {
      await rejected({ args: ['upgrade', '--from', from, '--json'], label });
    }
    await rejected({ args: ['upgrade', '--from', valid, '--from', valid, '--json'], label: '出現兩次' });
    await rejected({ args: ['upgrade', `--from=${valid}`, '--json'], label: '--from= 形式' });
    await rejected({ args: ['check', '--from', valid], label: '搭配 check' });
    await rejected({ args: ['upgrade', '--from'], label: '沒有值' });
    await rejected({ args: ['upgrade', '--from', valid, '--allow-downgrade'], label: '--allow-downgrade' });
    await rejected({ args: ['upgrade', '--from', valid, '--allow-downgrade=1'], label: '--allow-downgrade=' });
    await rejected({ args: ['upgrade', '--allow-downgrade'], label: '單獨 --allow-downgrade' });
    await rejected({ args: ['check', '--changed'], label: '--changed' });
    await rejected({ args: ['check', '--staged'], label: '--staged' });
  } finally {
    await rm(valid, { recursive: true, force: true });
    await rm(wrongName, { recursive: true, force: true });
    await rm(link, { force: true });
  }
});

test('安全：專案 .git/config 的 fsmonitor 與 filter 驅動不會被執行，預覽與套用都成功', async () => {
  const { sessionId, project } = await create();
  const marker = join(project, '..', 'upgrade-driver-ran');
  const script = join(project, '..', 'driver.sh');
  await writeFile(script, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\ncat\n`);
  await chmod(script, 0o755);
  await writeFile(join(project, '.git/config'), `[core]\n\tfsmonitor = ${script}\n[filter "x"]\n\tclean = ${script}\n`, { flag: 'a' });
  await writeFile(join(project, '.gitattributes'), '* filter=x\n');
  const files = await upgradeSource();
  const preview = await upgrade({ sessionId, files });
  assert.equal(preview.report.errors.length, 0, JSON.stringify(preview.report.errors));
  const applied = await upgrade({ sessionId, files, digest: preview.digest });
  assert.equal(applied.report.applied, true, JSON.stringify(applied.report.errors));
  assert.equal(existsSync(marker), false);
});

test('輸出不含工作區、專案或暫存資料夾的絕對路徑', async () => {
  const { sessionId, project } = await create();
  const files = await upgradeSource();
  const preview = await upgrade({ sessionId, files });
  const applied = await upgrade({ sessionId, files, digest: preview.digest });
  for (const text of [JSON.stringify(preview.report), JSON.stringify(applied.report)]) {
    for (const path of [workspace.dir, project, tmpRoot]) assert.ok(!text.includes(path), `輸出含有 ${path}`);
  }
});

test('暫存清除：找不到 studio.mjs 或專案不存在時都不留下暫存資料夾', async () => {
  const { sessionId } = await create();
  const saved = process.env.STUDIO_BIN;
  process.env.STUDIO_BIN = join(tmpRoot, 'missing-studio.mjs');
  try {
    await assert.rejects(upgrade({ sessionId, files: await upgradeSource() }), (error: unknown) => error instanceof SafeError && error.message.includes('找不到 studio.mjs'));
  } finally { process.env.STUDIO_BIN = saved; }
  assert.deepEqual(await leftovers(), []);
  await assert.rejects(upgrade({ sessionId: randomUUID(), files: await upgradeSource() }), (error: unknown) => error instanceof SafeError && error.message === '找不到有效的專案工作區');
  assert.deepEqual(await leftovers(), []);
});

/** 在 STUDIO_BIN 放一支包住真正 studio.mjs 的腳本：照常執行並記錄每次引數，再依模式竄改預覽後的來源或套用報告。標記腳本以 ESM 撰寫、路徑直接寫在腳本內（runStudio 的環境是最小環境，不能靠環境變數傳遞）。 @param input 模式與記錄檔路徑。 @returns 腳本路徑。 */
async function wrapStudio({ mode, log }: { mode: 'tamper-source' | 'tamper-report' | 'tamper-before-apply'; log: string }): Promise<string> {
  const real = await studioBinary();
  const path = join(tmpRoot, `wrap-${mode}.mjs`);
  await writeFile(path, `import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
if (${JSON.stringify(mode)} === 'tamper-before-apply' && args.includes('--yes')) {
  const file = args[args.indexOf('--from') + 1] + '/.studio/conventions.json';
  const value = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...value, description: '核對之後、studio 讀取之前被竄改' }, null, 2));
}
const run = spawnSync(process.execPath, [${JSON.stringify(real)}, ...args], { encoding: 'utf8', env: process.env });
let out = run.stdout;
const preview = !args.includes('--yes');
if (${JSON.stringify(mode)} === 'tamper-source' && preview) {
  const dir = args[args.indexOf('--from') + 1];
  const file = dir + '/.studio/conventions.json';
  const value = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...value, description: '預覽後被竄改' }, null, 2));
}
if (${JSON.stringify(mode)} === 'tamper-report' && !preview) {
  const report = JSON.parse(out);
  report.files = [...report.files, { path: '.studio/recipes/injected/recipe.json', action: 'create', sha256: 'f'.repeat(64) }];
  out = JSON.stringify(report);
}
process.stdout.write(out);
process.exit(run.status ?? 2);
`);
  return path;
}

test('sourceUnchanged：完全相同才為 true；改內容、多檔、缺檔、符號連結、大小不同都為 false', async () => {
  const dir = await mkdtemp(join(tmpRoot, 'same-'));
  const files = [
    { path: '.studio/conventions.json', text: '{"a":1}\n' },
    { path: '.studio/recipes/x/recipe.json', text: '{"b":2}\n' },
  ];
  const write = async () => {
    for (const file of files) {
      await mkdir(join(dir, file.path, '..'), { recursive: true });
      await writeFile(join(dir, file.path), file.text);
    }
  };
  await write();
  assert.equal(await sourceUnchanged({ dir, files }), true);
  await writeFile(join(dir, '.studio/conventions.json'), '{"a":2}\n');
  assert.equal(await sourceUnchanged({ dir, files }), false, '內容被改');
  await writeFile(join(dir, '.studio/conventions.json'), files[0].text);
  await writeFile(join(dir, '.studio/recipes/extra.json'), '{}');
  assert.equal(await sourceUnchanged({ dir, files }), false, '多出檔案');
  await rm(join(dir, '.studio/recipes/extra.json'));
  await rm(join(dir, '.studio/recipes/x/recipe.json'));
  assert.equal(await sourceUnchanged({ dir, files }), false, '缺檔');
  await symlink(join(dir, '.studio/conventions.json'), join(dir, '.studio/recipes/x/recipe.json'));
  assert.equal(await sourceUnchanged({ dir, files }), false, '符號連結不算一般檔案');
  await rm(join(dir, '.studio/recipes/x/recipe.json'));
  await writeFile(join(dir, '.studio/recipes/x/recipe.json'), '{"b":2} \n');
  assert.equal(await sourceUnchanged({ dir, files }), false, '大小不同');
  assert.equal(await sourceUnchanged({ dir: join(dir, 'nope'), files }), false, '資料夾不存在');
});

test('套用前重新核對來源：預覽後來源被改動時以固定訊息拒絕，不執行 --yes、不寫入、暫存來源已刪除', async () => {
  const { sessionId, project } = await create();
  const files = await upgradeSource();
  const preview = await upgrade({ sessionId, files });
  const log = join(tmpRoot, 'tamper-source.log');
  const saved = process.env.STUDIO_BIN;
  process.env.STUDIO_BIN = await wrapStudio({ mode: 'tamper-source', log });
  try {
    const before = await readTree({ dir: project });
    await assert.rejects(upgrade({ sessionId, files, digest: preview.digest }), (error: unknown) =>
      error instanceof SafeError && error.message === '升級來源在預覽後被改動，已停止且未寫入；請重新預覽' && error.code === undefined);
    assert.deepEqual(await readTree({ dir: project }), before, '專案不可被寫入');
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as string[]);
    assert.equal(calls.length, 1, '只執行了預覽，沒有第二次呼叫');
    assert.ok(calls.every(args => !args.includes('--yes')));
  } finally { process.env.STUDIO_BIN = saved; }
  assert.deepEqual(await leftovers(), []);
});

test('寫入後核對報告指紋：套用報告與預覽不一致時保留已寫入的結果並附上錯誤（不丟掉結果，呼叫端才知道專案已被改動）', async () => {
  const { sessionId } = await create();
  const files = await upgradeSource();
  const preview = await upgrade({ sessionId, files });
  const log = join(tmpRoot, 'tamper-report.log');
  const saved = process.env.STUDIO_BIN;
  process.env.STUDIO_BIN = await wrapStudio({ mode: 'tamper-report', log });
  try {
    const result = await upgrade({ sessionId, files, digest: preview.digest });
    assert.equal(result.report.applied, true, '專案已被寫入，結果不能丟掉');
    assert.ok(result.report.errors.some(error => (error as { message?: string }).message === '升級結果與預覽不一致，請執行架構驗收確認專案狀態'));
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as string[]);
    assert.equal(calls.length, 2, '預覽與套用各一次');
    assert.ok(calls[1].includes('--yes'));
  } finally { process.env.STUDIO_BIN = saved; }
  assert.deepEqual(await leftovers(), []);
});

test('--expect-source：sourceUnchanged 通過之後、studio 讀取之前來源被改動，studio 拒絕且不寫入任何檔案', async () => {
  const { sessionId, project } = await create();
  const files = await upgradeSource();
  const preview = await upgrade({ sessionId, files });
  const before = await readFile(join(project, '.studio/conventions.json'), 'utf8');
  const log = join(tmpRoot, 'tamper-before-apply.log');
  const saved = process.env.STUDIO_BIN;
  process.env.STUDIO_BIN = await wrapStudio({ mode: 'tamper-before-apply', log });
  try {
    const result = await upgrade({ sessionId, files, digest: preview.digest });
    assert.equal(result.report.applied, false);
    assert.ok(result.report.errors.some(error => String((error as { message?: string }).message).includes('來源內容與指定的雜湊不同')), JSON.stringify(result.report.errors));
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as string[]);
    assert.ok(calls.every(args => args.includes('--expect-source')), '每次執行都帶來源雜湊');
  } finally { process.env.STUDIO_BIN = saved; }
  assert.equal(await readFile(join(project, '.studio/conventions.json'), 'utf8'), before, '被竄改的來源不能寫進專案');
  assert.deepEqual(await leftovers(), []);
});

test('runStudio 守門：--expect-source 只能出現一次、只能搭配 upgrade、值須為 64 碼小寫十六進位', async () => {
  const { project } = await create();
  const valid = await mkdtemp(join(tmpRoot, upgradeSourcePrefix));
  const hash = 'a'.repeat(64);
  try {
    for (const [label, args] of [
      ['出現兩次', ['upgrade', '--from', valid, '--expect-source', hash, '--expect-source', hash]],
      ['= 形式', ['upgrade', '--from', valid, `--expect-source=${hash}`]],
      ['搭配 check', ['check', '--expect-source', hash]],
      ['沒有值', ['upgrade', '--from', valid, '--expect-source']],
      ['長度不對', ['upgrade', '--from', valid, '--expect-source', 'abc']],
      ['大寫', ['upgrade', '--from', valid, '--expect-source', 'A'.repeat(64)]],
    ] as Array<[string, string[]]>) {
      await assert.rejects(runStudio({ root: project, args }), (error: unknown) => error instanceof SafeError && error.message === '不允許的 studio 參數', label);
    }
  } finally { await rm(valid, { recursive: true, force: true }); }
});

test('isUpgradeSourcePath：任何 .git 開頭的路徑段（含大小寫變化）都不能進來', () => {
  for (const path of ['.studio/recipes/.git/config', '.studio/recipes/x/.GitAttributes', '.studio/recipes/.gitignore', '.studio/recipes/a/.github/x'])
    assert.equal(isUpgradeSourcePath(path), false, path);
  assert.equal(isUpgradeSourcePath('.studio/recipes/x/recipe.json'), true);
  assert.equal(isUpgradeSourcePath('.studio/conventions.json'), true);
});

test('升級來源可帶規範宣告的固定檔：未宣告、.studio 底下、sync 管理與 .git 開頭的路徑仍拒絕；雜湊與 studio 的 sourceDigest 相同', () => {
  const conventions = { path: '.studio/conventions.json', text: JSON.stringify({ fixed: ['apps/api/Fixed.cs', '.Studio/lock.json', 'agents.md', '.gitignore'] }) };
  const recipe = { path: '.studio/recipes/x/recipe.json', text: '{}' };
  const fixed = { path: 'apps/api/Fixed.cs', text: 'class Fixed {}\n' };
  const sessionId = '00000000-0000-4000-8000-000000000000';
  assert.ok(upgradeInputSchema.safeParse({ sessionId, files: [conventions, recipe, fixed] }).success);
  for (const path of ['apps/api/Other.cs', '.Studio/lock.json', 'agents.md', '.gitignore']) {
    assert.equal(upgradeInputSchema.safeParse({ sessionId, files: [conventions, { path, text: 'x' }] }).success, false, path);
  }
  assert.equal(isFixedUpgradePath({ path: 'apps/api/Fixed.cs', fixed: ['apps/api/Fixed.cs'] }), true);
  assert.equal(isFixedUpgradePath({ path: '.claude/settings.json', fixed: ['.claude/settings.json'] }), false);
  assert.equal(expectedSourceDigest([fixed, recipe, conventions]), sourceDigest({ conventionsText: conventions.text, recipes: new Map([[recipe.path, recipe.text]]), fixed: new Map([[fixed.path, fixed.text]]) }));
});

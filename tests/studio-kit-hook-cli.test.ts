/** @file 打包 studio.mjs 後驗證 Claude Code hook 子指令（stdin JSON、結束碼 0／1／2）、check --staged 與相關參數解析。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildStudio } from '../packages/studio-kit/build.mjs';
import { parseArgs } from '../packages/studio-kit/src/cli';

/** 打包後的 CLI 路徑。 */
let studio = '';
/** 測試結束時刪除的暫存資料夾。 */
const temps: string[] = [];
before(async () => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-build-'));
  temps.push(directory);
  studio = (await buildStudio({ outfile: join(directory, 'studio.mjs') })).outfile;
});
after(async () => { await Promise.all(temps.map(path => rm(path, { recursive: true, force: true }))); });

/** 執行打包後的 CLI，可提供 stdin。 @param input 工作目錄、參數與 stdin。 @returns 結束碼與輸出。 */
function cli({ cwd, args, input = '' }: { cwd: string; args: string[]; input?: string }) {
  const result = spawnSync(process.execPath, [studio, ...args], { cwd, input, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
/** 以固定身分執行 git。 @param input 工作目錄與參數。 */
function git({ cwd, args }: { cwd: string; args: string[] }) {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
}
/** 建立已 lock、要求 src 下檔名為 kebab-case 的暫存專案。 @param files 其他檔案。 @returns 專案根目錄。 */
async function project(files: Record<string, string> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'studio-hook-'));
  temps.push(root);
  const all = { '.studio/conventions.json': JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }] }), ...files };
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  assert.equal(cli({ cwd: root, args: ['lock'] }).status, 0);
  return root;
}

test('claude-post-edit：違規檔案回 2 並回饋，合規、專案外、.studio 內與沒有路徑都回 0', async () => {
  const root = await project({ 'src/Bad.ts': '', 'src/good.ts': '' });
  const edit = (filePath: string) => cli({ cwd: tmpdir(), args: ['hook', 'claude-post-edit'], input: JSON.stringify({ cwd: root, tool_name: 'Edit', tool_input: { file_path: filePath } }) });
  const bad = edit(join(root, 'src/Bad.ts'));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /src\/Bad\.ts/);
  assert.match(bad.stderr, /命名/);
  assert.equal(edit(join(root, 'src/good.ts')).status, 0);
  assert.equal(edit('src/good.ts').status, 0);
  assert.equal(edit(join(tmpdir(), 'Outside.ts')).status, 0);
  assert.equal(edit(join(root, '.studio/conventions.json')).status, 0);
  assert.equal(cli({ cwd: root, args: ['hook', 'claude-post-edit'], input: JSON.stringify({ cwd: root }) }).status, 0);
});

test('claude-stop：重試時放行，發現問題回 2，無效輸入回 1', async () => {
  const root = await project({ 'src/Bad.ts': '' });
  assert.equal(cli({ cwd: root, args: ['hook', 'claude-stop'], input: JSON.stringify({ cwd: root, stop_hook_active: true }) }).status, 0);
  const blocked = cli({ cwd: root, args: ['hook', 'claude-stop'], input: JSON.stringify({ cwd: root }) });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /src\/Bad\.ts/);
  assert.equal(cli({ cwd: root, args: ['hook', 'claude-stop'], input: 'not json' }).status, 1);
  const clean = await project({ 'src/good.ts': '' });
  assert.equal(cli({ cwd: clean, args: ['hook', 'claude-stop'], input: JSON.stringify({ cwd: clean }) }).status, 0);
});

test('check --staged 只檢查暫存區中的檔案；沒有 git 時結束碼 2', async () => {
  const root = await project({ 'src/good.ts': '' });
  assert.equal(cli({ cwd: root, args: ['check', '--staged'] }).status, 2);
  git({ cwd: root, args: ['init', '-q'] });
  git({ cwd: root, args: ['add', '-A'] });
  git({ cwd: root, args: ['commit', '-qm', 'init'] });
  await writeFile(join(root, 'src/StagedBad.ts'), '');
  await writeFile(join(root, 'src/UnstagedBad.ts'), '');
  git({ cwd: root, args: ['add', 'src/StagedBad.ts'] });
  const { status, stdout } = cli({ cwd: root, args: ['check', '--staged', '--json'] });
  assert.equal(status, 1);
  assert.deepEqual(JSON.parse(stdout).findings.map((finding: { path: string }) => finding.path), ['src/StagedBad.ts']);
});

test('參數解析：hook 需要名稱、--staged 只能搭配 check 且不能與 --changed 同時使用', () => {
  const hook = parseArgs(['hook', 'claude-stop']);
  assert.ok(!('error' in hook) && hook.command === 'hook' && hook.hookName === 'claude-stop');
  for (const argv of [['hook'], ['hook', 'unknown'], ['check', '--staged', '--changed'], ['lock', '--staged'], ['sync', '--list']]) {
    assert.ok('error' in parseArgs(argv), argv.join(' '));
  }
  assert.ok(!('error' in parseArgs(['sync', '--yes', '--json'])));
});

/** @file 打包 studio.mjs 後在暫存專案實際執行 sync：未啟用、預覽不寫入、寫入與冪等、保留手寫內容、git hooksPath、未核准、改規範後 check 回報過期。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildStudio } from '../packages/studio-kit/build.mjs';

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

/** 執行打包後的 CLI。 @param input 工作目錄與參數。 @returns 結束碼與輸出。 */
function cli({ cwd, args }: { cwd: string; args: string[] }) {
  const result = spawnSync(process.execPath, [studio, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
/** 以固定身分執行 git。 @param input 工作目錄與參數。 @returns 標準輸出。 */
function git({ cwd, args }: { cwd: string; args: string[] }) {
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
}
/** 建立已 lock 的暫存專案。 @param input 規範欄位、其他檔案與是否初始化 git。 @returns 專案根目錄。 */
async function project({ conventions, files = {}, repo = false }: { conventions: Record<string, unknown>; files?: Record<string, string>; repo?: boolean }) {
  const root = await mkdtemp(join(tmpdir(), 'studio-sync-'));
  temps.push(root);
  if (repo) git({ cwd: root, args: ['init', '-q'] });
  const all = { '.studio/conventions.json': JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', ...conventions }, null, 2), ...files };
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  assert.equal(cli({ cwd: root, args: ['lock'] }).status, 0);
  return root;
}
/** 執行 sync --json。 @param input 工作目錄與額外參數。 @returns 結束碼與報告。 */
function syncJson({ cwd, args = [] }: { cwd: string; args?: string[] }) {
  const result = cli({ cwd, args: ['sync', '--json', ...args] });
  return { status: result.status, report: JSON.parse(result.stdout) };
}

test('規範沒有 sync 時不產生任何內容', async () => {
  const root = await project({ conventions: {} });
  const result = cli({ cwd: root, args: ['sync', '--yes'] });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /規範未設定 sync/);
  assert.equal(existsSync(join(root, 'AGENTS.md')), false);
});

test('預覽不寫入；--yes 寫入全部目標並保留手寫內容；第二次全部已是最新；check 通過', async () => {
  const root = await project({ conventions: { sync: {}, naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }] }, files: { 'AGENTS.md': '# 團隊說明\n' } });
  const preview = syncJson({ cwd: root });
  assert.equal(preview.status, 0);
  assert.equal(preview.report.applied, false);
  assert.deepEqual(preview.report.targets.map((item: { target: string; status: string }) => [item.target, item.status]), [
    ['agents', 'update'], ['claude', 'create'], ['claudeHooks', 'create'], ['gitHook', 'create'], ['hooksPath', 'skipped'],
  ]);
  assert.equal(existsSync(join(root, 'CLAUDE.md')), false);

  const applied = cli({ cwd: root, args: ['sync', '--yes'] });
  assert.equal(applied.status, 0, applied.stdout);
  const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
  assert.match(agents, /^<!-- studio:begin /);
  assert.match(agents, /- `src\/\*\*\/\*\.ts`：須使用 kebab-case/);
  assert.ok(agents.endsWith('\n\n# 團隊說明\n'));
  assert.match(readFileSync(join(root, 'CLAUDE.md'), 'utf8'), /@AGENTS\.md/);
  assert.match(readFileSync(join(root, '.claude/settings.json'), 'utf8'), /hook claude-post-edit/);
  assert.ok(statSync(join(root, '.studio/hooks/pre-commit')).mode & 0o111);
  assert.equal(cli({ cwd: root, args: ['check'] }).status, 0);

  const again = syncJson({ cwd: root, args: ['--yes'] });
  assert.equal(again.status, 0);
  assert.deepEqual(again.report.targets.map((item: { status: string }) => item.status), ['unchanged', 'unchanged', 'unchanged', 'unchanged', 'skipped']);
  assert.match(cli({ cwd: root, args: ['sync'] }).stdout, /結果：全部已是最新/);
});

test('git repo：設定 core.hooksPath；既有其他 hooksPath 時改為手動處理且不覆蓋', async () => {
  const root = await project({ conventions: { sync: {} }, repo: true });
  assert.equal(cli({ cwd: root, args: ['sync', '--yes'] }).status, 0);
  assert.equal(git({ cwd: root, args: ['config', '--get', 'core.hooksPath'] }).trim(), '.studio/hooks');

  const husky = await project({ conventions: { sync: {} }, repo: true });
  git({ cwd: husky, args: ['config', 'core.hooksPath', '.husky'] });
  const { status, report } = syncJson({ cwd: husky, args: ['--yes'] });
  assert.equal(status, 0);
  const hooksPath = report.targets.find((item: { target: string }) => item.target === 'hooksPath');
  assert.equal(hooksPath.status, 'manual');
  assert.equal(git({ cwd: husky, args: ['config', '--get', 'core.hooksPath'] }).trim(), '.husky');
});

test('規範未核准時拒絕；改規範並重新 lock 後 check 回報過期，sync 後恢復', async () => {
  const root = await project({ conventions: { sync: { claudeHooks: false, gitHook: false } } });
  assert.equal(cli({ cwd: root, args: ['sync', '--yes'] }).status, 0);
  const conventionsPath = join(root, '.studio/conventions.json');
  const changed = { ...JSON.parse(readFileSync(conventionsPath, 'utf8')), fixed: [] as string[], description: '新增說明' };
  await writeFile(conventionsPath, JSON.stringify(changed, null, 2));
  const refused = syncJson({ cwd: root, args: ['--yes'] });
  assert.equal(refused.status, 2);
  assert.ok(refused.report.errors.length > 0);

  assert.equal(cli({ cwd: root, args: ['lock'] }).status, 0);
  const check = JSON.parse(cli({ cwd: root, args: ['check', '--json'] }).stdout);
  assert.deepEqual(check.findings.map((finding: { rule: string; path: string }) => [finding.rule, finding.path]), [['sync', 'AGENTS.md']]);
  assert.equal(cli({ cwd: root, args: ['sync', '--yes'] }).status, 0);
  assert.equal(cli({ cwd: root, args: ['check'] }).status, 0);
});

test('AGENTS.md 是符號連結時改為手動處理：不寫入連結與目標檔，其餘目標照常寫入', async () => {
  const root = await project({ conventions: { sync: {} }, files: { 'REAL.md': '# 真正的檔案\n' } });
  await symlink('REAL.md', join(root, 'AGENTS.md'));
  const preview = syncJson({ cwd: root });
  assert.deepEqual(preview.report.targets.map((item: { target: string; status: string }) => [item.target, item.status]), [
    ['agents', 'manual'], ['claude', 'create'], ['claudeHooks', 'create'], ['gitHook', 'create'], ['hooksPath', 'skipped'],
  ]);
  assert.match(preview.report.targets[0].reason, /符號連結/);
  const applied = syncJson({ cwd: root, args: ['--yes'] });
  assert.equal(applied.status, 0);
  assert.ok(lstatSync(join(root, 'AGENTS.md')).isSymbolicLink());
  assert.equal(readFileSync(join(root, 'REAL.md'), 'utf8'), '# 真正的檔案\n');
  assert.ok(existsSync(join(root, 'CLAUDE.md')));
  assert.ok(existsSync(join(root, '.studio/hooks/pre-commit')));
});

test('pre-commit 失去執行權限：預覽列為更新，--yes 補回權限', async () => {
  const root = await project({ conventions: { sync: {} } });
  assert.equal(cli({ cwd: root, args: ['sync', '--yes'] }).status, 0);
  const hook = join(root, '.studio/hooks/pre-commit');
  chmodSync(hook, 0o644);
  const preview = syncJson({ cwd: root });
  const target = preview.report.targets.find((item: { target: string }) => item.target === 'gitHook');
  assert.deepEqual([target.status, target.reason], ['update', '補上執行權限']);
  assert.equal(statSync(hook).mode & 0o111, 0);
  assert.equal(syncJson({ cwd: root, args: ['--yes'] }).status, 0);
  assert.ok(statSync(hook).mode & 0o111);
  assert.ok(syncJson({ cwd: root }).report.targets.every((item: { status: string }) => item.status === 'unchanged' || item.status === 'skipped'));
});

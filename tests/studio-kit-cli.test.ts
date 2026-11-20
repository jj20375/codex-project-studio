/** @file 打包 studio.mjs 後在暫存資料夾實際執行，驗證結束碼、文字與 JSON 輸出、lock、--changed、--root 與外部指令。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildStudio } from '../packages/studio-kit/build.mjs';
import { parseArgs } from '../packages/studio-kit/src/cli';

/** 打包後的 CLI 路徑。 */
let studio = '';
/** 測試結束時刪除的暫存資料夾。 */
const temps: string[] = [];
/** 目前的 Node 執行檔，避免依賴 PATH。 */
const node = JSON.stringify(process.execPath);
/** 最小規範，各測試覆寫需要的欄位。 */
const base = { schemaVersion: 1, name: 'demo', version: '1.0.0' };

before(async () => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-build-'));
  temps.push(directory);
  studio = (await buildStudio({ outfile: join(directory, 'studio.mjs') })).outfile;
});
after(async () => { await Promise.all(temps.map(path => rm(path, { recursive: true, force: true }))); });

/** 建立暫存專案；conventions 寫到 .studio/conventions.json。 @param input 規範欄位與其他檔案。 @returns 專案根目錄。 */
async function project({ conventions, files = {} }: { conventions: Record<string, unknown>; files?: Record<string, string> }) {
  const root = await mkdtemp(join(tmpdir(), 'studio-cli-'));
  temps.push(root);
  const all = { '.studio/conventions.json': JSON.stringify({ ...base, ...conventions }, null, 2), ...files };
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}
/** 執行打包後的 CLI，關閉色彩以便比對文字。 @param input 工作目錄與參數。 @returns 結束碼與輸出。 */
function cli({ cwd, args }: { cwd: string; args: string[] }) {
  const result = spawnSync(process.execPath, [studio, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
/** 執行 check --json 並解析報告。 @param input 工作目錄與額外參數。 @returns 結束碼與報告。 */
function checkJson({ cwd, args = [] }: { cwd: string; args?: string[] }) {
  const result = cli({ cwd, args: ['check', '--json', ...args] });
  return { status: result.status, report: JSON.parse(result.stdout) };
}
/** 以固定身分執行 git。 @param input 工作目錄與參數。 */
function git({ cwd, args }: { cwd: string; args: string[] }) {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
}

test('--help 與 --version 不論位置與其他旗標都優先，其餘錯誤組合仍回報錯誤', () => {
  const command = (argv: string[]) => { const options = parseArgs(argv); return 'error' in options ? 'error' : options.command; };
  assert.equal(command(['check', '--help']), 'help');
  assert.equal(command(['--help', 'check']), 'help');
  assert.equal(command(['check', '--json', '-h']), 'help');
  assert.equal(command(['check', '--version']), 'version');
  assert.equal(command(['--version', 'check', '--changed']), 'version');
  assert.equal(command(['check', '--version', '--help']), 'help');
  assert.equal(command(['check']), 'check');
  assert.equal(command(['lock', '--json']), 'error');
  assert.equal(command(['--root']), 'error');
  assert.equal(command(['bogus']), 'error');
});

test('--version 輸出套件版本，打包檔頭註明工具版本', async () => {
  const { version } = JSON.parse(await readFile('packages/studio-kit/package.json', 'utf8'));
  const result = cli({ cwd: tmpdir(), args: ['--version'] });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), version);
  const [shebang, header] = readFileSync(studio, 'utf8').split('\n');
  assert.equal(shebang, '#!/usr/bin/env node');
  assert.ok(header.includes(`studio ${version}`));
  assert.ok(statSync(studio).size < 700 * 1024, '打包檔應壓縮到遠低於 1 MiB，才能被 studio 自己的檔案大小上限檢查');
});

test('找不到規範、未知參數與規範設定錯誤都以結束碼 2 結束，設定錯誤時不執行指令', async () => {
  const empty = await mkdtemp(join(tmpdir(), 'studio-empty-'));
  temps.push(empty);
  const missing = cli({ cwd: empty, args: ['check'] });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /找不到 \.studio\/conventions\.json/);
  const unknown = cli({ cwd: empty, args: ['check', '--fast'] });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /不認得的參數 --fast/);
  const root = await project({ conventions: { naming: [{ include: 'src/**' }], commands: [{ id: 'never', name: '不應執行', run: `${node} -e "process.exit(1)"` }] } });
  const { status, report } = checkJson({ cwd: root });
  assert.equal(status, 2);
  assert.deepEqual(report.commands, []);
  assert.ok(report.configErrors.some((error: { path: string }) => error.path === 'naming[0].style'));
});

test('lock 後檢查通過；從子資料夾執行也會找到根目錄', async () => {
  const root = await project({
    conventions: { fixed: ['.editorconfig'], naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }] },
    files: { '.editorconfig': 'root = true\n', 'src/order-list.ts': '' },
  });
  const locked = cli({ cwd: root, args: ['lock'] });
  assert.equal(locked.status, 0);
  assert.match(locked.stdout, /已更新 \.studio\/lock\.json/);
  const lock = JSON.parse(await readFile(join(root, '.studio/lock.json'), 'utf8'));
  assert.deepEqual(Object.keys(lock.fixed), ['.editorconfig']);
  const result = cli({ cwd: join(root, 'src'), args: ['check'] });
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /結果：0 項未通過、0 項已核准、0 個過期例外；檢查 2 個檔案、略過 0 個/);
  assert.match(result.stdout, /未使用 git/);
});

test('未 lock、修改固定檔、lock 後修改規範都會回報', async () => {
  const root = await project({ conventions: { fixed: ['.editorconfig'] }, files: { '.editorconfig': 'root = true\n' } });
  const rules = (report: { findings: Array<{ rule: string; path: string }> }) => report.findings.map(finding => [finding.rule, finding.path]);
  let { status, report } = checkJson({ cwd: root });
  assert.equal(status, 1);
  assert.deepEqual(rules(report), [['lock', '.studio/lock.json']]);
  cli({ cwd: root, args: ['lock'] });
  await writeFile(join(root, '.editorconfig'), 'root = false\n');
  ({ status, report } = checkJson({ cwd: root }));
  assert.deepEqual(rules(report), [['fixed', '.editorconfig']]);
  await writeFile(join(root, '.studio/conventions.json'), JSON.stringify({ ...base, fixed: [] }));
  ({ status, report } = checkJson({ cwd: root }));
  assert.equal(status, 1);
  assert.deepEqual(rules(report), [['lock', '.studio/conventions.json']]);
});

test('固定檔不存在時拒絕產生 lock', async () => {
  const root = await project({ conventions: { fixed: ['.editorconfig', 'missing.txt'] }, files: { '.editorconfig': '' } });
  const result = cli({ cwd: root, args: ['lock'] });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /missing\.txt/);
  assert.equal(existsSync(join(root, '.studio/lock.json')), false);
});

test('固定檔是符號連結或超過 1 MiB 時拒絕產生 lock，與 check 的判斷一致', async () => {
  const root = await project({ conventions: { fixed: ['link.txt', 'big.txt'] }, files: { 'target.txt': 'x', 'big.txt': 'x'.repeat(1024 * 1024 + 1) } });
  await symlink('target.txt', join(root, 'link.txt'));
  const result = cli({ cwd: root, args: ['lock'] });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /link\.txt（符號連結）/);
  assert.match(result.stderr, /big\.txt（超過 1 MiB）/);
  assert.equal(existsSync(join(root, '.studio/lock.json')), false);
});

test('外部指令回報成功、失敗、找不到與逾時；--no-commands 略過', async () => {
  const root = await project({ conventions: { commands: [
    { id: 'ok', name: '成功', run: `${node} -e "process.exit(0)"` },
    { id: 'bad', name: '失敗', run: `${node} -e "console.log('建置失敗'); process.exit(3)"` },
    { id: 'missing', name: '不存在', run: 'studio-kit-no-such-command' },
    { id: 'slow', name: '逾時', run: `${node} -e "setTimeout(() => {}, 30000)"`, timeoutSeconds: 1 },
  ] } });
  cli({ cwd: root, args: ['lock'] });
  const { status, report } = checkJson({ cwd: root });
  assert.equal(status, 1);
  assert.deepEqual(report.commands.map((command: { id: string; status: string }) => [command.id, command.status]), [['ok', 'passed'], ['bad', 'failed'], ['missing', 'not-found'], ['slow', 'timeout']]);
  assert.equal(report.commands[1].exitCode, 3);
  assert.match(report.commands[1].outputTail, /建置失敗/);
  assert.match(cli({ cwd: root, args: ['check', '--no-commands'] }).stdout, /結果：0 項未通過/);
  const skipped = checkJson({ cwd: root, args: ['--no-commands'] });
  assert.equal(skipped.status, 0);
  assert.deepEqual(skipped.report.commands, []);
});

test('--changed 只檢查 git 變動檔案並只執行標記 changed 的指令；沒有 git 時結束碼 2', async () => {
  const root = await project({
    conventions: {
      naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }],
      commands: [
        { id: 'quick', name: '快速', run: `${node} -e "process.exit(0)"`, changed: true },
        { id: 'full', name: '完整', run: `${node} -e "process.exit(0)"` },
      ],
    },
    files: { 'src/OldName.ts': '' },
  });
  cli({ cwd: root, args: ['lock'] });
  const noGit = cli({ cwd: root, args: ['check', '--changed'] });
  assert.equal(noGit.status, 2);
  assert.match(noGit.stderr, /需要 git/);
  git({ cwd: root, args: ['init', '-q'] });
  git({ cwd: root, args: ['add', '-A'] });
  git({ cwd: root, args: ['commit', '-qm', 'init'] });
  await writeFile(join(root, 'src/NewName.ts'), '');
  const { status, report } = checkJson({ cwd: root, args: ['--changed'] });
  assert.equal(status, 1);
  assert.equal(report.mode, 'changed');
  assert.deepEqual(report.findings.map((finding: { path: string }) => finding.path), ['src/NewName.ts']);
  assert.deepEqual(report.commands.map((command: { id: string }) => command.id), ['quick']);
  const full = checkJson({ cwd: root, args: ['--no-commands'] });
  assert.deepEqual(full.report.findings.map((finding: { path: string }) => finding.path), ['src/NewName.ts', 'src/OldName.ts']);
  await writeFile(join(root, '.git/index'), 'corrupt');
  const broken = cli({ cwd: root, args: ['check', '--changed', '--no-commands'] });
  assert.equal(broken.status, 2);
  assert.match(broken.stderr, /無法取得 git 變動清單/);
});

test('找不到 typescript 時略過重複 UI 檢查並說明原因；--root 可從其他位置指定專案', async () => {
  const root = await project({
    conventions: { adapters: { 'tsx-duplicate-ui': { include: ['web/**/*.tsx'] } } },
    files: { 'web/Page.tsx': 'export const P = () => <div />;\n' },
  });
  cli({ cwd: root, args: ['lock'] });
  const { status, report } = checkJson({ cwd: tmpdir(), args: ['--root', root] });
  assert.equal(status, 0);
  assert.ok(report.notes.some((note: string) => note.includes('typescript')));
});

test('lock 記錄範本檔，範本被修改後 check 回報', async () => {
  const root = await project({ conventions: {}, files: { '.studio/recipes/a/recipe.json': '{}\n', '.studio/recipes/a/x.tpl': 'x\n' } });
  const locked = cli({ cwd: root, args: ['lock'] });
  assert.equal(locked.status, 0, locked.stderr);
  assert.match(locked.stdout, /範本檔 2 個/);
  const lock = JSON.parse(await readFile(join(root, '.studio/lock.json'), 'utf8'));
  assert.deepEqual(Object.keys(lock.recipes), ['.studio/recipes/a/recipe.json', '.studio/recipes/a/x.tpl']);
  assert.equal(checkJson({ cwd: root }).status, 0);
  await writeFile(join(root, '.studio/recipes/a/x.tpl'), 'changed\n');
  const { status, report } = checkJson({ cwd: root });
  assert.equal(status, 1);
  assert.deepEqual(report.findings.map((finding: { rule: string; path: string }) => [finding.rule, finding.path]), [['lock', '.studio/recipes/a/x.tpl']]);
});

test('lock 拒絕二進位或符號連結的範本檔，不寫入 lock.json', async () => {
  const binary = await project({ conventions: {}, files: { '.studio/recipes/a/recipe.json': '{}\n', '.studio/recipes/a/bin.dat': 'a\0b' } });
  const refused = cli({ cwd: binary, args: ['lock'] });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /\.studio\/recipes\/a\/bin\.dat（含有二進位內容）/);
  assert.match(refused.stderr, /未產生 lock/);
  assert.equal(existsSync(join(binary, '.studio/lock.json')), false);

  const linked = await project({ conventions: {}, files: { '.studio/recipes/a/recipe.json': '{}\n', 'target.txt': 'x\n' } });
  await symlink('../../../target.txt', join(linked, '.studio/recipes/a/link.tpl'));
  const refusedLink = cli({ cwd: linked, args: ['lock'] });
  assert.equal(refusedLink.status, 2);
  assert.match(refusedLink.stderr, /\.studio\/recipes\/a\/link\.tpl（符號連結）/);
  assert.equal(existsSync(join(linked, '.studio/lock.json')), false);
});

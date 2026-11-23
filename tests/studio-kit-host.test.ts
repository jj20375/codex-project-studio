/** @file 驗證檔案系統與外部指令外殼：根目錄搜尋、git 與走訪兩種列檔、略過連結（含上層資料夾是連結）與大型檔、變動清單、指令成功、失敗、找不到與逾時。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { buildStudio } from '../packages/studio-kit/build.mjs';
import { runCommand, runCommands, tail } from '../packages/studio-kit/src/commands';
import { changedFiles, createReader, findRoot, linkedParentReason, listFiles, typeScriptLoader } from '../packages/studio-kit/src/files';
import { readRecipeFiles, readRegularFile } from '../packages/studio-kit/src/project-io';
import type { Command } from '../packages/studio-kit/src/validation';
import { isolatedEnv } from './studio-kit-test-env';

/** 測試結束時刪除的暫存資料夾。 */
const temps: string[] = [];
after(async () => { await Promise.all(temps.map(path => rm(path, { recursive: true, force: true }))); });

/** 建立暫存資料夾並寫入檔案。 @param files 路徑與內容。 @returns 資料夾路徑。 */
async function folder(files: Record<string, string | Buffer>) {
  const root = await mkdtemp(join(tmpdir(), 'studio-host-'));
  temps.push(root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}
/** 以固定身分執行 git，避免依賴本機 git 設定。 @param input 工作目錄與參數。 */
function git({ cwd, args }: { cwd: string; args: string[] }) {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
}
/** 測試用指令，補齊 schema 預設值。 @param override 欄位。 @returns 指令設定。 */
function command(override: Partial<Command> & { run: string }): Command {
  return { id: 'cmd', name: '指令', timeoutSeconds: 600, changed: false, ...override };
}
/** 目前的 Node 執行檔，避免依賴 PATH。 */
const node = JSON.stringify(process.execPath);

test('從子資料夾往上找規範檔；--root 指向沒有規範的資料夾回傳 null', async () => {
  const root = await folder({ '.studio/conventions.json': '{}', 'a/b/c.txt': '' });
  assert.equal(findRoot({ start: join(root, 'a/b') }), root);
  assert.equal(findRoot({ start: tmpdir(), explicit: root }), root);
  assert.equal(findRoot({ start: root, explicit: 'a' }), null);
});

test('沒有 git 時走訪資料夾並套用預設排除，符號連結與超過 1 MiB 的檔案列入略過', async () => {
  const root = await folder({ 'src/a.ts': '', 'node_modules/x/index.js': '', 'src/bin/Debug/a.dll': '', 'big.txt': Buffer.alloc(1024 * 1024 + 1) });
  await symlink(join(root, 'src/a.ts'), join(root, 'link.ts'));
  const listing = listFiles({ root });
  assert.equal(listing.git, false);
  assert.deepEqual(listing.files, ['src/a.ts']);
  assert.deepEqual(listing.skipped, [{ path: 'big.txt', reason: '超過 1 MiB' }, { path: 'link.ts', reason: '符號連結' }]);
});

test('有 git 時遵守 .gitignore 並包含未追蹤檔案；讀到 NUL 位元組視為二進位檔', async () => {
  const root = await folder({ '.gitignore': 'ignored.txt\n', 'ignored.txt': '', 'tracked.txt': '', 'image.bin': Buffer.from([1, 0, 2]) });
  git({ cwd: root, args: ['init', '-q'] });
  const listing = listFiles({ root });
  assert.equal(listing.git, true);
  assert.deepEqual(listing.files, ['.gitignore', 'image.bin', 'tracked.txt']);
  const read = createReader({ root });
  assert.deepEqual(read('tracked.txt'), { text: '' });
  assert.deepEqual(read('image.bin'), { skip: '含有二進位內容' });
});

test('變動清單：沒有 git、尚無 HEAD、已有提交三種情況', async () => {
  const root = await folder({ 'a.txt': '1', 'b.txt': '1' });
  assert.equal(changedFiles({ root }), 'no-git');
  git({ cwd: root, args: ['init', '-q'] });
  assert.equal(changedFiles({ root }), 'all');
  git({ cwd: root, args: ['add', '-A'] });
  git({ cwd: root, args: ['commit', '-qm', 'init'] });
  await writeFile(join(root, 'a.txt'), '2');
  await writeFile(join(root, 'c.txt'), '');
  assert.deepEqual(changedFiles({ root }), ['a.txt', 'c.txt']);
});

test('git 指令失敗時回傳 git-error，不當成沒有變動', async () => {
  const root = await folder({ 'a.txt': '1' });
  git({ cwd: root, args: ['init', '-q'] });
  git({ cwd: root, args: ['add', '-A'] });
  git({ cwd: root, args: ['commit', '-qm', 'init'] });
  await writeFile(join(root, '.git/index'), 'corrupt');
  assert.equal(changedFiles({ root }), 'git-error');
});

test('tail 只保留最後幾行', () => {
  assert.equal(tail({ text: 'a\nb\nc\n\n', lines: 2 }), 'b\nc');
});

test('外部指令回報成功、失敗、找不到、逾時，並在 cwd 執行', async () => {
  const root = await folder({ 'sub/.keep': '' });
  assert.equal((await runCommand({ command: command({ run: `${node} -e "process.exit(0)"` }), root })).status, 'passed');
  const failed = await runCommand({ command: command({ run: `${node} -e "console.log('建置失敗'); process.exit(3)"` }), root });
  assert.deepEqual([failed.status, failed.exitCode], ['failed', 3]);
  assert.match(failed.outputTail, /建置失敗/);
  assert.equal((await runCommand({ command: command({ run: 'studio-kit-no-such-command' }), root })).status, 'not-found');
  const slow = await runCommand({ command: command({ run: `${node} -e "setTimeout(() => {}, 30000)"`, timeoutSeconds: 1 }), root });
  assert.equal(slow.status, 'timeout');
  assert.ok(slow.durationMs < 10000);
  const cwd = await runCommand({ command: command({ run: `${node} -e "process.stdout.write(process.cwd())"`, cwd: 'sub' }), root });
  assert.ok(cwd.outputTail.endsWith('sub'));
});

test('--changed 模式只執行標記 changed 的指令', async () => {
  const root = await folder({});
  const commands = [command({ id: 'quick', run: `${node} -e "0"`, changed: true }), command({ id: 'full', run: `${node} -e "0"` })];
  assert.deepEqual((await runCommands({ commands, root, changedMode: true })).map(result => result.id), ['quick']);
  assert.deepEqual((await runCommands({ commands, root, changedMode: false })).map(result => result.id), ['quick', 'full']);
});

test('多位元組字元被切在兩次寫入之間時仍正確解碼', async () => {
  const root = await folder({});
  const script = "process.stdout.write(Buffer.from([0xe5])); setTimeout(() => process.stdout.write(Buffer.from([0xbb, 0xba])), 50)";
  const result = await runCommand({ command: command({ run: `${node} -e ${JSON.stringify(script)}` }), root });
  assert.equal(result.status, 'passed');
  assert.equal(result.outputTail, '建');
});

test('逾時會終止整個子程序樹，包含孫程序', async () => {
  const root = await folder({});
  const script = "const { spawn } = require('node:child_process'); const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' }); require('node:fs').writeFileSync('pid.txt', String(child.pid)); setTimeout(() => {}, 30000)";
  const result = await runCommand({ command: command({ run: `${node} -e ${JSON.stringify(script)}`, timeoutSeconds: 1 }), root });
  assert.equal(result.status, 'timeout');
  const pid = Number(await readFile(join(root, 'pid.txt'), 'utf8'));
  assert.ok(pid > 0);
  let alive = true;
  for (let attempt = 0; attempt < 20 && alive; attempt++) {
    try { process.kill(pid, 0); await new Promise(resolve => setTimeout(resolve, 100)); } catch { alive = false; }
  }
  assert.equal(alive, false);
});

test('TypeScript 載入：沒設環境變數時從專案的 node_modules 載入', async () => {
  const root = await folder({ 'node_modules/typescript/index.js': 'module.exports = { marker: 1 };' });
  const previous = process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR;
  delete process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR;
  try {
    const loaded = typeScriptLoader({ root })(['node_modules']) as unknown as { marker?: number } | null;
    assert.equal(loaded?.marker, 1);
  } finally {
    if (previous === undefined) delete process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR;
    else process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR = previous;
  }
});

test('TypeScript 載入：設了 STUDIO_TRUSTED_TYPESCRIPT_DIR 時改用受信任位置，不載入專案內的假模組', async () => {
  const root = await folder({ 'node_modules/typescript/index.js': 'module.exports = { marker: 1 };' });
  const previous = process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR;
  process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR = join(import.meta.dirname, '..');
  try {
    const loaded = typeScriptLoader({ root })(['node_modules']) as unknown as { createSourceFile?: unknown; marker?: number } | null;
    assert.equal(typeof loaded?.createSourceFile, 'function');
    assert.equal(loaded?.marker, undefined);
  } finally {
    if (previous === undefined) delete process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR;
    else process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR = previous;
  }
});

test('TypeScript 載入：受信任位置不存在時回傳 null，不退回專案內的模組', async () => {
  const root = await folder({ 'node_modules/typescript/index.js': 'module.exports = { marker: 1 };' });
  const previous = process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR;
  // 放在專案外的不存在位置；若放在專案內，Node 會往上找到專案的 node_modules，測試就失去意義。
  process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR = `${root}-missing-trusted`;
  try {
    assert.equal(typeScriptLoader({ root })(['node_modules']), null);
  } finally {
    if (previous === undefined) delete process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR;
    else process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR = previous;
  }
});

test('TypeScript 載入：設為空字串時也不退回專案內的模組', async () => {
  const root = await folder({ 'node_modules/typescript/index.js': 'module.exports = { marker: 1 };' });
  const previous = process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR;
  process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR = '';
  try {
    assert.equal(typeScriptLoader({ root })(['node_modules']), null);
  } finally {
    if (previous === undefined) delete process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR;
    else process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR = previous;
  }
});

/** 建立 git 專案：索引含 p/secret.txt 與 q/a.txt，之後 p 被換成指向專案外的連結、q 被整個刪除。 @returns 專案根目錄與專案外的資料夾。 */
async function tamperedProject() {
  const root = await folder({ 'ok/nested/a.txt': 'fine', 'p/secret.txt': 'inside', 'q/a.txt': 'gone' });
  const outside = await folder({ 'secret.txt': 'TOP-SECRET' });
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore', env: isolatedEnv() });
  execFileSync('git', ['add', '-A'], { cwd: root, stdio: 'ignore', env: isolatedEnv() });
  await rm(join(root, 'p'), { recursive: true });
  await symlink(outside, join(root, 'p'));
  await rm(join(root, 'q'), { recursive: true });
  return { root, outside };
}

test('上層資料夾是符號連結：listFiles 略過並說明原因，已刪除實體的索引項目維持忽略', async () => {
  const { root } = await tamperedProject();
  const listing = listFiles({ root });
  assert.equal(listing.git, true);
  assert.ok(!listing.files.includes('p/secret.txt'));
  assert.deepEqual(listing.skipped.filter(entry => entry.path === 'p/secret.txt'), [{ path: 'p/secret.txt', reason: '上層資料夾是符號連結' }]);
  assert.equal(linkedParentReason, '上層資料夾是符號連結');
  assert.ok(!listing.files.includes('q/a.txt'));
  assert.ok(!listing.skipped.some(entry => entry.path === 'q/a.txt'));
  assert.ok(listing.files.includes('ok/nested/a.txt'));
});

test('上層資料夾是符號連結：createReader 與 readRegularFile 不讀取；一般巢狀資料夾照常讀取', async () => {
  const { root } = await tamperedProject();
  const read = createReader({ root });
  assert.deepEqual(read('p/secret.txt'), { skip: '上層資料夾是符號連結' });
  assert.deepEqual(read('a/../x'), { skip: '無法讀取' });
  assert.deepEqual(read('ok/nested/a.txt'), { text: 'fine' });
  assert.equal(readRegularFile({ root, path: 'p/secret.txt' }), null);
  assert.equal(readRegularFile({ root, path: 'ok/nested/a.txt' }), 'fine');
});

test('打包後的 check 不會讀到上層是符號連結的檔案內容，並把它列入 skipped', async () => {
  const { root } = await tamperedProject();
  const conventions = { schemaVersion: 1, name: 'demo', version: '1.0.0', content: [{ include: '**/*.txt', forbid: 'TOP-SECRET', message: '不可含祕密' }] };
  await mkdir(join(root, '.studio'), { recursive: true });
  await writeFile(join(root, '.studio/conventions.json'), JSON.stringify(conventions));
  const directory = await mkdtemp(join(tmpdir(), 'studio-build-'));
  temps.push(directory);
  const { outfile } = await buildStudio({ outfile: join(directory, 'studio.mjs') });
  const result = spawnSync(process.execPath, [outfile, 'check', '--json', '--no-commands'], { cwd: root, encoding: 'utf8', env: isolatedEnv() });
  const report = JSON.parse(result.stdout) as { findings: Array<{ path: string }>; skipped: Array<{ path: string; reason: string }> };
  assert.ok(!report.findings.some(finding => finding.path === 'p/secret.txt'), result.stdout);
  assert.deepEqual(report.skipped.filter(entry => entry.path === 'p/secret.txt'), [{ path: 'p/secret.txt', reason: '上層資料夾是符號連結' }]);
  assert.ok(!result.stdout.includes('TOP-SECRET'));
});

test('studio lock：fixed 路徑的上層是符號連結時不讀取也不鎖定，回報原因且不產生 lock', async () => {
  const { root } = await tamperedProject();
  const conventions = { schemaVersion: 1, name: 'demo', version: '1.0.0', fixed: ['p/secret.txt'] };
  await mkdir(join(root, '.studio'), { recursive: true });
  await writeFile(join(root, '.studio/conventions.json'), JSON.stringify(conventions));
  const directory = await mkdtemp(join(tmpdir(), 'studio-build-'));
  temps.push(directory);
  const { outfile } = await buildStudio({ outfile: join(directory, 'studio.mjs') });
  const result = spawnSync(process.execPath, [outfile, 'lock'], { cwd: root, encoding: 'utf8', env: isolatedEnv() });
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /p\/secret\.txt（上層資料夾是符號連結）/);
  assert.equal(existsSync(join(root, '.studio/lock.json')), false);
  assert.ok(!(result.stdout + result.stderr).includes('TOP-SECRET'));
});

test('readRecipeFiles：範本資料夾是符號連結時不讀取其內容（即使檔案清單列出）', async () => {
  const root = await folder({ '.studio/recipes/ok/recipe.json': '{}' });
  const outside = await folder({ 'secret.txt': 'TOP-SECRET' });
  await symlink(outside, join(root, '.studio/recipes/evil'));
  const files = readRecipeFiles({ root, id: 'evil', files: ['.studio/recipes/evil/secret.txt'] });
  assert.equal(files.size, 0);
  assert.deepEqual([...readRecipeFiles({ root, id: 'ok', files: ['.studio/recipes/ok/recipe.json'] })], [['recipe.json', '{}']]);
});

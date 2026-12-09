/** @file 打包 studio.mjs 後在暫存專案實際執行 upgrade：參數、非打包執行、預覽不寫入、寫入與保留規則、冪等、寫入後檢查、各拒絕條件、來源與專案端安全、失敗還原、--json、hook 仍可用。測試只操作暫存資料夾，並隔離開發者的 git 設定。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildStudio } from '../packages/studio-kit/build.mjs';
import { main, parseArgs } from '../packages/studio-kit/src/cli';
import { isFixedSourcePath, readUpgradeSource, sourceDigest } from '../packages/studio-kit/src/upgrade-source';
import { upgradeWriteErrors } from '../packages/studio-kit/src/upgrade-command';
import { versionGateExitCode } from '../packages/studio-kit/src/version';
import { isolatedEnv } from './studio-kit-test-env';

/** 打包後的 CLI 路徑。 */
let studio = '';
/** 測試結束時刪除的暫存資料夾。 */
const temps: string[] = [];
/** 範例專案（NestJS 後端模組與共用 UI 元件）。 */
const fixture = join(__dirname, 'fixtures/studio-kit/nest-recipes');
before(async () => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-build-'));
  temps.push(directory);
  studio = (await buildStudio({ outfile: join(directory, 'studio.mjs') })).outfile;
});
after(async () => { await Promise.all(temps.map(path => rm(path, { recursive: true, force: true }))); });

/** 建立暫存資料夾。 @returns 路徑。 */
function temp(): string {
  const path = join(tmpdir(), `studio-upgrade-${Math.random().toString(36).slice(2, 10)}`);
  mkdirSync(path, { recursive: true });
  temps.push(path);
  return path;
}
/** 執行打包後的 CLI。 @param input 工作目錄與參數。 @returns 結束碼與輸出。 */
function cli({ cwd, args }: { cwd: string; args: string[] }) {
  const result = spawnSync(process.execPath, [studio, ...args], { cwd, encoding: 'utf8', env: isolatedEnv() });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
/** 以固定身分執行 git；PATH 前面加上目前的 node，讓 hook 內的 node 與測試相同版本。 @param input 工作目錄與參數。 @returns 標準輸出。 */
function git({ cwd, args }: { cwd: string; args: string[] }) {
  const env = { ...isolatedEnv(), PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}` };
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
}
/** 讀取並解析 JSON 檔。 @param path 路徑。 @returns 內容。 */
function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8'));
}
/** 修改資料夾內的 .studio/conventions.json。 @param input 資料夾與修改函式。 */
function editConventions({ dir, mutate }: { dir: string; mutate: (value: Record<string, unknown>) => void }): void {
  const path = join(dir, '.studio/conventions.json');
  const value = readJson(path);
  mutate(value);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}
/** 寫入檔案並建立上層資料夾。 @param input 資料夾、相對路徑與內容。 */
function put({ dir, path, text }: { dir: string; path: string; text: string | Buffer }): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}
/** 資料夾內所有項目（含符號連結本身與權限）的雜湊，排除 .git；用來證明沒有任何寫入。 @param root 資料夾。 @returns 路徑到摘要的物件。 */
function treeDigest(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  const visit = (directory: string) => {
    for (const name of readdirSync(join(root, directory)).sort()) {
      const path = directory ? `${directory}/${name}` : name;
      if (path === '.git') continue;
      const info = lstatSync(join(root, path));
      if (info.isSymbolicLink()) result[path] = 'link';
      else if (info.isDirectory()) { result[path] = 'dir'; visit(path); } else result[path] = `${createHash('sha256').update(readFileSync(join(root, path))).digest('hex')}:${info.mode & 0o777}`;
    }
  };
  visit('');
  return result;
}
/** 業務檔案的摘要：排除 .studio/、AGENTS.md、CLAUDE.md、.claude/ 與 .git/。 @param root 專案根目錄。 @returns 路徑到雜湊的物件。 */
function businessDigest(root: string): Record<string, string> {
  return Object.fromEntries(Object.entries(treeDigest(root)).filter(([path]) => !/^(\.studio|\.claude)(\/|$)/.test(path) && path !== 'AGENTS.md' && path !== 'CLAUDE.md'));
}

/** 建立專案的選項。 */
interface ProjectOptions {
  /** 專案現有的開發準則。 */ guidelines?: unknown[];
  /** lock 之前額外放入的檔案。 */ files?: Record<string, string>;
  /** 規範的額外欄位。 */ conventions?: Record<string, unknown>;
}
/** 建立已 lock、已 sync 的 v1 專案：複製範例、加上保留設定、放入假的舊版 studio.mjs。 @param options 選項。 @returns 專案根目錄。 */
function project({ guidelines, files = {}, conventions = {} }: ProjectOptions = {}): string {
  const root = temp();
  cpSync(fixture, root, { recursive: true });
  put({ dir: root, path: 'apps/api/src/Legacy.ts', text: '/** @file 舊程式，待改名。 */\n' });
  editConventions({
    dir: root,
    mutate: value => {
      Object.assign(value, {
        sync: {}, exceptions: [{ rule: 'naming', path: 'apps/api/src/Legacy.ts', reason: '舊程式待改名', approvedBy: '王小明' }],
        variables: { team: 'core' }, ignore: ['tmp/**'], ...conventions,
      });
      if (guidelines) value.guidelines = guidelines;
    },
  });
  put({ dir: root, path: '.studio/studio.mjs', text: '#!/usr/bin/env node\n// studio 0.0.1：舊版\n' });
  for (const [path, text] of Object.entries(files)) put({ dir: root, path, text });
  git({ cwd: root, args: ['init', '-q'] });
  assert.equal(cli({ cwd: root, args: ['lock'] }).status, 0);
  const synced = cli({ cwd: root, args: ['sync', '--yes'] });
  assert.equal(synced.status, 0, synced.stdout);
  writeFileSync(join(root, 'AGENTS.md'), `${readFileSync(join(root, 'AGENTS.md'), 'utf8')}\n# 團隊備忘\n不要刪除這段。\n`);
  return root;
}
/** 建立升級來源：複製範例的 .studio，補上 sync、改版本並套用修改。 @param input 版本與修改函式（參數為來源資料夾）。 @returns 來源資料夾。 */
function source({ version = '1.1.0', mutate }: { version?: string; mutate?: (dir: string) => void } = {}): string {
  const dir = temp();
  cpSync(join(fixture, '.studio'), join(dir, '.studio'), { recursive: true });
  editConventions({ dir, mutate: value => { value.version = version; value.sync = {}; } });
  mutate?.(dir);
  return dir;
}
/** 標準的新版來源：新增變數與範本、修改範本說明、刪除 ui-component。 @param dir 來源資料夾。 */
function evolve(dir: string): void {
  editConventions({ dir, mutate: value => { value.description = '新版規範'; value.variables = { region: 'tw' }; } });
  put({ dir, path: '.studio/recipes/report-page/recipe.json', text: JSON.stringify({ schemaVersion: 1, id: 'report-page', name: '報表頁', description: '建立報表頁元件', files: [{ template: 'page.tsx.tpl', target: 'apps/web/src/components/{{name.pascal}}Page.tsx' }] }, null, 2) });
  put({ dir, path: '.studio/recipes/report-page/page.tsx.tpl', text: '/** @file {{name.pascal}} 頁面。 */\nexport {};\n' });
  const path = join(dir, '.studio/recipes/api-module/recipe.json');
  const recipe = readJson(path);
  recipe.description = '建立 controller、service、module（新版說明）';
  writeFileSync(path, `${JSON.stringify(recipe, null, 2)}\n`);
  rmSync(join(dir, '.studio/recipes/ui-component'), { recursive: true });
}
/** 檔案變更的簡表。 */
interface Change { path: string; action: string; kind: string; sha256: string | null }
/** 升級報告中測試用到的欄位。 */
interface Report {
  from: { name: string; version: string } | null; to: { name: string; version: string } | null; studio: { from: string | null; to: string };
  files: Change[]; rules: { changed: string[]; guidelines: string; preserved: { exceptions: Array<{ rule: string; path: string; approvedBy: string }>; variables: string[]; ignore: string[] }; addedVariables: string[] };
  sync: Array<{ target: string; status: string; path: string }>; ignored: Array<{ path: string; reason: string }>; notes: string[]; applied: boolean;
  check: { ok: boolean; findings: Array<{ rule: string; path: string }> } | null; errors: Array<{ path: string; message: string }>;
}
/** 執行 upgrade --json。 @param input 專案、來源與額外參數。 @returns 結束碼、報告與原始輸出。 */
function upgrade({ root, from, args = [] }: { root: string; from: string; args?: string[] }) {
  const result = cli({ cwd: root, args: ['upgrade', '--from', from, '--json', ...args] });
  return { status: result.status, report: JSON.parse(result.stdout) as Report, stdout: result.stdout, stderr: result.stderr };
}
/** 報告輸出不得含專案或來源的絕對路徑（含 realpath 形式）。 @param input 輸出文字與資料夾。 */
function assertNoAbsolutePaths({ text, dirs }: { text: string; dirs: string[] }): void {
  for (const dir of dirs) {
    assert.ok(!text.includes(dir), `輸出含有絕對路徑 ${dir}`);
    assert.ok(!text.includes(realpathSync(dir)), `輸出含有絕對路徑 ${realpathSync(dir)}`);
  }
}
/** 拒絕的共同斷言：結束碼 2、沒有寫入。 @param input 專案、來源、拒絕前的摘要與額外參數。 @returns 報告。 */
function assertRejected({ root, from, before, args = [] }: { root: string; from: string; before: Record<string, string>; args?: string[] }): Report {
  const result = upgrade({ root, from, args: ['--yes', ...args] });
  assert.equal(result.status, 2, result.stdout);
  assert.equal(result.report.applied, false);
  assert.ok(result.report.errors.length > 0);
  assert.deepEqual(treeDigest(root), before);
  assertNoAbsolutePaths({ text: result.stdout, dirs: [root, from] });
  return result.report;
}

test('參數：upgrade 需要 --from；--from、--allow-downgrade 只能搭配 upgrade；--from 需要值', () => {
  const root = project();
  const missing = cli({ cwd: root, args: ['upgrade'] });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /upgrade 需要 --from/);
  assert.equal(cli({ cwd: root, args: ['check', '--from', 'x'] }).status, 2);
  assert.equal(cli({ cwd: root, args: ['check', '--allow-downgrade'] }).status, 2);
  const novalue = cli({ cwd: root, args: ['upgrade', '--from'] });
  assert.equal(novalue.status, 2);
  assert.match(novalue.stderr, /--from 需要指定來源資料夾/);
  assert.equal(cli({ cwd: root, args: ['upgrade', '--from', '--json'] }).status, 2);
  assert.equal(cli({ cwd: root, args: ['upgrade', '--from=x'] }).status, 2);
  assert.match(cli({ cwd: root, args: ['check', '--yes'] }).stderr, /--yes 只能搭配 new、sync 或 upgrade/);
  assert.match(cli({ cwd: root, args: ['lock', '--json'] }).stderr, /--json 只能搭配 check、new、sync 或 upgrade/);
  assert.match(cli({ cwd: root, args: ['help'] }).stdout, /upgrade\s+依新版藍圖更新/);
});

test('參數：new 之後的 --from 與 --allow-downgrade 仍是範本參數', () => {
  const parsed = parseArgs(['new', 'widget', 'demo', '--from', 'x', '--allow-downgrade']);
  assert.ok(!('error' in parsed));
  if (!('error' in parsed)) assert.deepEqual(parsed.newArgs, ['widget', 'demo', '--from', 'x', '--allow-downgrade']);
});

test('非打包執行：同一程序呼叫 main 沒有 binaryPath 時拒絕，專案沒有任何變更', async () => {
  const root = project();
  const from = source({ mutate: evolve });
  const before = treeDigest(root);
  let out = '';
  const status = await main({ argv: ['upgrade', '--from', from, '--json', '--root', root, '--yes'], io: { cwd: root, stdout: text => { out += text; }, stderr: () => undefined, color: false } });
  assert.equal(status, 2);
  const report = JSON.parse(out) as Report;
  assert.match(report.errors[0].message, /不是打包後的 studio\.mjs/);
  assert.deepEqual(treeDigest(root), before);
  /** binaryPath 指向沒有打包 banner 的檔案也一樣拒絕。 */
  const fake = join(temp(), 'studio.mjs');
  writeFileSync(fake, 'console.log(1)\n');
  out = '';
  const again = await main({ argv: ['upgrade', '--from', from, '--json', '--root', root], io: { cwd: root, stdout: text => { out += text; }, stderr: () => undefined, color: false, binaryPath: fake } });
  assert.equal(again, 2);
  assert.match((JSON.parse(out) as Report).errors[0].message, /不是打包後的 studio\.mjs/);
});

test('預覽不寫入：列出 .studio、範本新增修改刪除與 AGENTS.md，專案所有檔案不變', () => {
  const root = project();
  const from = source({ mutate: evolve });
  const before = treeDigest(root);
  const result = upgrade({ root, from });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(result.report.applied, false);
  assert.equal(result.report.check, null);
  assert.deepEqual(result.report.files.map(file => [file.path, file.action, file.kind]), [
    ['.studio/conventions.json', 'update', 'conventions'],
    ['.studio/lock.json', 'update', 'lock'],
    ['.studio/recipes/api-module/recipe.json', 'update', 'recipe'],
    ['.studio/recipes/report-page/page.tsx.tpl', 'create', 'recipe'],
    ['.studio/recipes/report-page/recipe.json', 'create', 'recipe'],
    ['.studio/recipes/ui-component/Component.tsx.tpl', 'remove', 'recipe'],
    ['.studio/recipes/ui-component/recipe.json', 'remove', 'recipe'],
    ['.studio/studio.mjs', 'update', 'studio'],
    ['AGENTS.md', 'update', 'sync'],
  ]);
  for (const file of result.report.files) {
    if (file.path === '.studio/lock.json' || file.action === 'remove') assert.equal(file.sha256, null);
    else assert.match(file.sha256 ?? '', /^[0-9a-f]{64}$/);
  }
  assert.deepEqual(result.report.from, { name: 'nest-recipes', version: '1.0.0' });
  assert.deepEqual(result.report.to, { name: 'nest-recipes', version: '1.1.0' });
  assert.equal(result.report.studio.from, '0.0.1');
  assert.deepEqual(treeDigest(root), before);
  assertNoAbsolutePaths({ text: result.stdout, dirs: [root, from] });
  /** 文字輸出：標題、清單與結果行。 */
  const text = cli({ cwd: root, args: ['upgrade', '--from', from] });
  assert.equal(text.status, 0);
  assert.match(text.stdout, /^studio upgrade：nest-recipes 1\.0\.0 → 1\.1\.0（studio 0\.0\.1 → /);
  assert.match(text.stdout, /- 移除  \.studio\/recipes\/ui-component\/recipe\.json（功能範本）/);
  assert.match(text.stdout, /結果：尚未寫入；確認清單後加上 --yes 套用/);
  assert.match(text.stdout, /保留專案設定：例外 1 筆、變數 team、region、ignore 1 筆/);
  assert.match(text.stdout, /• naming {2}apps\/api\/src\/Legacy\.ts（核准：王小明）/);
  assert.match(text.stdout, /補上變數：region/);
  assert.deepEqual(treeDigest(root), before);
});

test('--yes：規則取來源、保留專案設定、補上變數、刪除範本、安裝 studio.mjs、check 通過、業務檔案不變', () => {
  const root = project();
  const from = source({ mutate: evolve });
  const business = businessDigest(root);
  const result = upgrade({ root, from, args: ['--yes'] });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(result.report.applied, true);
  assert.equal(result.report.check?.ok, true);
  const merged = readJson(join(root, '.studio/conventions.json'));
  const expected = readJson(join(from, '.studio/conventions.json'));
  for (const key of ['schemaVersion', 'name', 'version', 'description', 'layers', 'boundaries', 'required', 'naming', 'headers', 'content', 'fixed', 'commands', 'adapters', 'sync']) {
    assert.deepEqual(merged[key], expected[key], key);
  }
  assert.deepEqual(merged.exceptions, [{ rule: 'naming', path: 'apps/api/src/Legacy.ts', reason: '舊程式待改名', approvedBy: '王小明' }]);
  assert.deepEqual(merged.ignore, ['tmp/**']);
  assert.deepEqual(merged.variables, { team: 'core', region: 'tw' });
  assert.deepEqual(result.report.rules.addedVariables, ['region']);
  assert.deepEqual(result.report.rules.changed, ['version', 'description']);
  assert.equal(existsSync(join(root, '.studio/recipes/ui-component')), false);
  assert.ok(existsSync(join(root, '.studio/recipes/report-page/recipe.json')));
  assert.ok(readFileSync(join(root, '.studio/studio.mjs')).equals(readFileSync(studio)));
  const checked = cli({ cwd: root, args: ['check', '--json', '--no-commands'] });
  assert.equal(checked.status, 0, checked.stdout);
  assert.ok(!(JSON.parse(checked.stdout) as Report['check'] & { findings: Array<{ rule: string }> })?.findings.some(finding => finding.rule === 'lock' || finding.rule === 'sync'));
  const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
  assert.match(agents, /report-page/);
  assert.doesNotMatch(agents, /ui-component/);
  assert.match(agents, /# 團隊備忘\n不要刪除這段。/);
  assert.deepEqual(businessDigest(root), business);
});

test('guidelines：來源非空取來源；來源沒有則保留專案', () => {
  const sourceGuidelines = [{ id: 'new-rule', name: '新準則', rules: ['新規則'], verification: [] }];
  const root = project({ guidelines: [{ id: 'old-rule', name: '舊準則', rules: ['舊規則'], verification: [] }] });
  const taken = upgrade({ root, from: source({ mutate: dir => editConventions({ dir, mutate: value => { value.guidelines = sourceGuidelines; } }) }), args: ['--yes'] });
  assert.equal(taken.status, 0, taken.stdout);
  assert.equal(taken.report.rules.guidelines, 'source');
  assert.deepEqual(readJson(join(root, '.studio/conventions.json')).guidelines, sourceGuidelines);
  const kept = project({ guidelines: [{ id: 'old-rule', name: '舊準則', rules: ['舊規則'], verification: [] }] });
  const result = upgrade({ root: kept, from: source(), args: ['--yes'] });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(result.report.rules.guidelines, 'project');
  assert.equal((readJson(join(kept, '.studio/conventions.json')).guidelines as Array<{ id: string }>)[0].id, 'old-rule');
});

test('冪等：第二次升級沒有任何變更，lock.json 不變，文字輸出為已是最新', () => {
  const root = project();
  const from = source({ mutate: evolve });
  assert.equal(upgrade({ root, from, args: ['--yes'] }).status, 0);
  const lock = readFileSync(join(root, '.studio/lock.json'), 'utf8');
  const before = treeDigest(root);
  const again = upgrade({ root, from, args: ['--yes'] });
  assert.equal(again.status, 0, again.stdout);
  assert.deepEqual(again.report.files, []);
  assert.equal(again.report.applied, true);
  assert.ok(again.report.sync.length > 0);
  assert.ok(again.report.sync.every(item => item.status === 'unchanged'), JSON.stringify(again.report.sync));
  assert.equal(again.report.sync.find(item => item.target === 'hooksPath')?.status, 'unchanged');
  assert.equal(readFileSync(join(root, '.studio/lock.json'), 'utf8'), lock);
  assert.deepEqual(treeDigest(root), before);
  const text = cli({ cwd: root, args: ['upgrade', '--from', from, '--yes'] });
  assert.equal(text.status, 0);
  assert.match(text.stdout, /結果：已是最新，沒有需要寫入的變更/);
  assert.match(cli({ cwd: root, args: ['upgrade', '--from', from] }).stdout, /結果：已是最新\n/);
});

test('寫入後檢查：新規則讓既有程式違規時結束碼 1，檔案已寫入但程式不被修改', () => {
  const root = project();
  const from = source({ mutate: dir => editConventions({ dir, mutate: value => { value.headers = [...(value.headers as unknown[]), { include: 'apps/api/src/**/*.ts', pattern: '^// LICENSE', message: '須有授權標頭' }]; } }) });
  const business = businessDigest(root);
  const result = upgrade({ root, from, args: ['--yes'] });
  assert.equal(result.status, 1, result.stdout);
  assert.equal(result.report.applied, true);
  assert.equal(result.report.check?.ok, false);
  assert.ok(result.report.check?.findings.some(finding => finding.rule === 'headers' && finding.path === 'apps/api/src/app.module.ts'));
  assert.deepEqual(businessDigest(root), business);
  assert.deepEqual((readJson(join(root, '.studio/conventions.json')).headers as unknown[]).length, 3);
  /** 結果行：已寫入，檢查結果接在後面。 */
  const again = cli({ cwd: root, args: ['upgrade', '--from', from] });
  assert.equal(again.status, 0);
});

test('未核准：規範被改、lock 不存在、範本被改都拒絕且沒有寫入', () => {
  const from = source({ mutate: evolve });
  const edited = project();
  editConventions({ dir: edited, mutate: value => { value.description = '偷偷修改'; } });
  let before = treeDigest(edited);
  const report = assertRejected({ root: edited, from, before });
  assert.match(report.errors[0].message, /有未經核准的修改/);
  assert.ok(report.errors.some(error => /規範檔已修改/.test(error.message)));

  const noLock = project();
  rmSync(join(noLock, '.studio/lock.json'));
  before = treeDigest(noLock);
  assert.ok(assertRejected({ root: noLock, from, before }).errors.some(error => /尚未建立 \.studio\/lock\.json/.test(error.message)));

  const recipe = project();
  writeFileSync(join(recipe, '.studio/recipes/api-module/service.ts.tpl'), '// 被改過\n');
  before = treeDigest(recipe);
  assert.ok(assertRejected({ root: recipe, from, before }).errors.some(error => /範本已修改/.test(error.message)));
});

test('版本閘門：較舊拒絕、--allow-downgrade 放行；相同版本內容相同只更新 studio.mjs；相同版本內容不同拒絕；名稱不同一律拒絕', () => {
  const root = project();
  const before = treeDigest(root);
  const older = assertRejected({ root, from: source({ version: '0.9.0' }), before });
  assert.match(older.errors[0].message, /--allow-downgrade/);
  assert.equal(older.errors[0].path, '來源 conventions.json:version');
  const forced = upgrade({ root, from: source({ version: '0.9.0' }), args: ['--yes', '--allow-downgrade'] });
  assert.equal(forced.status, 0, forced.stdout);
  assert.equal(forced.report.applied, true);
  assert.equal(readJson(join(root, '.studio/conventions.json')).version, '0.9.0');

  const same = project();
  const preview = upgrade({ root: same, from: source({ version: '1.0.0' }) });
  assert.equal(preview.status, 0, preview.stdout);
  assert.deepEqual(preview.report.files.map(file => [file.path, file.kind]), [['.studio/studio.mjs', 'studio']]);
  assert.equal(upgrade({ root: same, from: source({ version: '1.0.0' }), args: ['--yes'] }).status, 0);

  const changed = project();
  const changedSource = source({ version: '1.0.0', mutate: dir => editConventions({ dir, mutate: value => { value.naming = [{ include: 'apps/api/src/**/*.ts', style: 'camelCase' }]; } }) });
  const rejected = assertRejected({ root: changed, from: changedSource, before: treeDigest(changed) });
  assert.match(rejected.errors[0].message, /與專案相同，但規範或功能範本內容不同/);

  const named = project();
  const other = source({ mutate: dir => editConventions({ dir, mutate: value => { value.name = 'other-blueprint'; } }) });
  const beforeNamed = treeDigest(named);
  assert.match(assertRejected({ root: named, from: other, before: beforeNamed }).errors[0].message, /不是同一套藍圖/);
  assert.match(assertRejected({ root: named, from: other, before: beforeNamed, args: ['--allow-downgrade'] }).errors[0].message, /不是同一套藍圖/);
});

test('來源規範不合法：不是 JSON、未知欄位、不合法的正規式、範本使用未宣告的佔位符都拒絕，錯誤路徑帶來源前綴', () => {
  const cases: Array<{ name: string; mutate: (dir: string) => void; prefix: string }> = [
    { name: '不是 JSON', mutate: dir => put({ dir, path: '.studio/conventions.json', text: '{ not json' }), prefix: '來源 conventions.json' },
    { name: '未知欄位', mutate: dir => editConventions({ dir, mutate: value => { value.unknownField = 1; } }), prefix: '來源 conventions.json' },
    { name: '不合法的正規式', mutate: dir => editConventions({ dir, mutate: value => { value.naming = [{ include: 'apps/**', pattern: '(' }]; } }), prefix: '來源 conventions.json:naming[0].pattern' },
    { name: '未宣告的佔位符', mutate: dir => put({ dir, path: '.studio/recipes/api-module/service.ts.tpl', text: '/** @file {{param.nope}} */\n' }), prefix: '來源 recipes/api-module/' },
  ];
  for (const item of cases) {
    const root = project();
    const from = source({ mutate: item.mutate });
    const report = assertRejected({ root, from, before: treeDigest(root) });
    assert.ok(report.errors.every(error => error.path.startsWith(item.prefix.split(':')[0])), `${item.name}：${JSON.stringify(report.errors)}`);
    assert.ok(report.errors.some(error => error.path.startsWith(item.prefix)), `${item.name}：${JSON.stringify(report.errors)}`);
  }
});

test('來源規範：BOM 開頭可正常讀取；__proto__ 鍵拒絕且錯誤最多顯示 20 筆加摘要', () => {
  const root = project();
  const bom = source({ mutate: dir => writeFileSync(join(dir, '.studio/conventions.json'), `﻿${readFileSync(join(dir, '.studio/conventions.json'), 'utf8')}`) });
  assert.equal(upgrade({ root, from: bom }).status, 0);

  const poisoned = source({ mutate: dir => editConventions({ dir, mutate: value => { value.variables = { region: 'tw' }; } }) });
  const text = readFileSync(join(poisoned, '.studio/conventions.json'), 'utf8').replace(/}\s*$/, `, "extra": [${Array.from({ length: 30 }, () => '{"__proto__": 1}').join(',')}] }`);
  writeFileSync(join(poisoned, '.studio/conventions.json'), text);
  const report = assertRejected({ root, from: poisoned, before: treeDigest(root) });
  assert.equal(report.errors.length, 21);
  assert.match(report.errors[0].path, /^來源 conventions\.json:extra\[0\]\.__proto__$/);
  assert.equal(report.errors[20].path, '(其他)');
  assert.match(report.errors[20].message, /還有 10 個錯誤未列出/);
});

test('專案規範含 __proto__ 鍵時拒絕', () => {
  const root = project();
  const path = join(root, '.studio/conventions.json');
  writeFileSync(path, readFileSync(path, 'utf8').replace(/}\s*$/, ', "extra": {"__proto__": 1} }'));
  const before = treeDigest(root);
  const result = upgrade({ root, from: source(), args: ['--yes'] });
  assert.equal(result.status, 2, result.stdout);
  assert.deepEqual(treeDigest(root), before);
});

test('來源安全：連結、過大、二進位、不合法檔名一律拒絕且沒有寫入', () => {
  const outside = temp();
  put({ dir: outside, path: 'secret.txt', text: 'TOP-SECRET' });
  const cases: Array<{ name: string; mutate: (dir: string) => void }> = [
    { name: 'recipes/x 是指向來源外的連結', mutate: dir => symlinkSync(outside, join(dir, '.studio/recipes/x')) },
    { name: 'recipe.json 是連結', mutate: dir => { const path = join(dir, '.studio/recipes/api-module/recipe.json'); rmSync(path); symlinkSync(join(outside, 'secret.txt'), path); } },
    { name: '.studio 是連結', mutate: dir => { const real = temp(); renameSync(join(dir, '.studio'), join(real, '.studio')); symlinkSync(join(real, '.studio'), join(dir, '.studio')); } },
    { name: '檔案超過 1 MiB', mutate: dir => put({ dir, path: '.studio/recipes/api-module/big.txt', text: 'a'.repeat(1024 * 1024 + 1) }) },
    { name: '含 NUL', mutate: dir => put({ dir, path: '.studio/recipes/api-module/bin.dat', text: Buffer.from([65, 0, 66]) }) },
    { name: '檔名含空白', mutate: dir => put({ dir, path: '.studio/recipes/api-module/a b.txt', text: 'x' }) },
  ];
  for (const item of cases) {
    const root = project();
    const from = source({ mutate: item.mutate });
    const report = assertRejected({ root, from, before: treeDigest(root) });
    assert.ok(!JSON.stringify(report).includes('TOP-SECRET'), item.name);
  }
});

test('來源的 lock.json、hooks、README 列入 ignored 且不影響結果；來源 .studio 以外的內容不會出現在專案', () => {
  const root = project();
  const from = source({
    mutate: dir => {
      evolve(dir);
      put({ dir, path: '.studio/lock.json', text: '{ 壞掉的 lock' });
      put({ dir, path: '.studio/hooks/pre-commit', text: '#!/bin/sh\nexit 1\n' });
      put({ dir, path: '.studio/README.md', text: '# 來源說明\n' });
      put({ dir, path: 'apps/evil.ts', text: 'export {};\n' });
    },
  });
  const business = businessDigest(root);
  const result = upgrade({ root, from, args: ['--yes'] });
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(result.report.ignored.map(item => item.path), ['.studio/README.md', '.studio/hooks', '.studio/lock.json']);
  assert.ok(result.report.ignored.every(item => item.reason.length > 0));
  assert.equal(existsSync(join(root, 'apps/evil.ts')), false);
  assert.deepEqual(businessDigest(root), business);
  assert.equal(readFileSync(join(root, '.studio/hooks/pre-commit'), 'utf8').includes('exit 1'), false);
  assert.equal(readJson(join(root, '.studio/lock.json')).schemaVersion, 1);
});

test('專案端安全：範本資料夾內的符號連結、studio.mjs 是資料夾、conventions.json 是連結都拒絕', () => {
  const from = source({ mutate: evolve });
  const outside = temp();
  put({ dir: outside, path: 'secret.txt', text: 'TOP-SECRET' });
  const linked = project();
  symlinkSync(join(outside, 'secret.txt'), join(linked, '.studio/recipes/api-module/extra.txt'));
  const report = assertRejected({ root: linked, from, before: treeDigest(linked) });
  assert.ok(report.errors.some(error => error.path === '.studio/recipes/api-module/extra.txt'), JSON.stringify(report.errors));

  const directory = project();
  rmSync(join(directory, '.studio/studio.mjs'));
  mkdirSync(join(directory, '.studio/studio.mjs'));
  const second = assertRejected({ root: directory, from, before: treeDigest(directory) });
  assert.equal(second.errors[0].path, '.studio/studio.mjs');
  assert.match(second.errors[0].message, /不是一般檔案/);

  const conventionsLink = project();
  const real = join(temp(), 'conventions.json');
  renameSync(join(conventionsLink, '.studio/conventions.json'), real);
  symlinkSync(real, join(conventionsLink, '.studio/conventions.json'));
  const third = assertRejected({ root: conventionsLink, from, before: treeDigest(conventionsLink) });
  assert.equal(third.errors[0].path, '.studio/conventions.json');
});

test('專案的 .studio 是符號連結時拒絕，不跟隨連結讀取或寫入', () => {
  const root = project();
  const real = join(temp(), 'studio-real');
  renameSync(join(root, '.studio'), real);
  symlinkSync(real, join(root, '.studio'));
  const from = source({ mutate: evolve });
  const beforeRoot = treeDigest(root);
  const beforeReal = treeDigest(real);
  const result = upgrade({ root, from, args: ['--yes'] });
  assert.equal(result.status, 2, result.stdout);
  assert.equal(result.report.errors[0].path, '.studio');
  assert.match(result.report.errors[0].message, /符號連結/);
  assert.deepEqual(treeDigest(root), beforeRoot);
  assert.deepEqual(treeDigest(real), beforeReal);
  assertNoAbsolutePaths({ text: result.stdout, dirs: [root, from, real] });
});

test('寫入路徑驗證：.studio 以外只允許 sync 管理的檔案；不合法與只差大小寫的路徑都拒絕', () => {
  assert.deepEqual(upgradeWriteErrors({ paths: ['.studio/studio.mjs', '.studio/hooks/pre-commit', '.studio/recipes/a/b.json', 'AGENTS.md', 'CLAUDE.md', '.claude/settings.json'] }), []);
  const bad = ['.git/config', 'src/app.ts', '.studio/../x', '.studio', '.Studio/x', '.studio/.gitignore', '/etc/passwd', '.studio/recipes/a b'];
  assert.deepEqual(upgradeWriteErrors({ paths: bad }).map(error => error.path).sort(), [...bad].sort());
  const dup = upgradeWriteErrors({ paths: ['.studio/recipes/a/Foo.json', '.studio/recipes/a/foo.json'] });
  assert.deepEqual(dup.map(error => error.path), ['.studio/recipes/a/foo.json']);
  assert.match(dup[0].message, /只差大小寫/);
});

test('只差大小寫的範本改名（刪除 Foo.txt、新增 foo.txt）被保守地拒絕，沒有寫入', () => {
  const root = project({ files: { '.studio/recipes/api-module/Foo.txt': '舊\n' } });
  const from = source({ mutate: dir => put({ dir, path: '.studio/recipes/api-module/foo.txt', text: '新\n' }) });
  const report = assertRejected({ root, from, before: treeDigest(root) });
  assert.ok(report.errors.some(error => /只差大小寫/.test(error.message)), JSON.stringify(report.errors));
  assert.match(cli({ cwd: root, args: ['help'] }).stdout, /只差大小寫的改名/);
});

test('來源沒有 recipes 資料夾：預覽清楚列出所有專案範本將被移除，並在 notes 說明', () => {
  const root = project();
  const from = source({ mutate: dir => rmSync(join(dir, '.studio/recipes'), { recursive: true }) });
  const before = treeDigest(root);
  const preview = upgrade({ root, from });
  assert.equal(preview.status, 0, preview.stdout);
  const removed = preview.report.files.filter(file => file.action === 'remove').map(file => file.path);
  assert.equal(removed.length, 7);
  assert.ok(removed.every(path => path.startsWith('.studio/recipes/')));
  assert.ok(preview.report.notes.some(note => /來源沒有 \.studio\/recipes，專案的 7 個範本檔案都會移除/.test(note)), JSON.stringify(preview.report.notes));
  assert.deepEqual(treeDigest(root), before);
  const text = cli({ cwd: root, args: ['upgrade', '--from', from] });
  assert.equal(text.stdout.match(/^- 移除 {2}\.studio\/recipes\//gm)?.length, 7);
  assert.match(text.stdout, /來源沒有 \.studio\/recipes/);
  const applied = upgrade({ root, from, args: ['--yes'] });
  assert.equal(applied.status, 0, applied.stdout);
  assert.equal(readdirSync(join(root, '.studio/recipes')).length, 0);
  assert.equal(upgrade({ root, from, args: ['--yes'] }).report.files.length, 0);
});

test('規範語意相同、專案排版不同：保留專案原文，lock 以實際文字計算，之後 check 沒有 lock 或 sync 問題', () => {
  const root = project();
  const path = join(root, '.studio/conventions.json');
  writeFileSync(path, JSON.stringify(readJson(path)));
  assert.equal(cli({ cwd: root, args: ['lock'] }).status, 0);
  const original = readFileSync(path, 'utf8');
  const lockBefore = readFileSync(join(root, '.studio/lock.json'), 'utf8');
  const from = source({ version: '1.0.0' });
  const preview = upgrade({ root, from });
  assert.deepEqual(preview.report.files.map(file => file.path), ['.studio/studio.mjs']);
  const applied = upgrade({ root, from, args: ['--yes'] });
  assert.equal(applied.status, 0, applied.stdout);
  assert.equal(readFileSync(path, 'utf8'), original);
  assert.equal(readFileSync(join(root, '.studio/lock.json'), 'utf8'), lockBefore);
  const checked = cli({ cwd: root, args: ['check', '--json', '--no-commands'] });
  assert.equal(checked.status, 0, checked.stdout);
  const findings = (JSON.parse(checked.stdout) as { findings: Array<{ rule: string }> }).findings;
  assert.ok(!findings.some(finding => finding.rule === 'lock' || finding.rule === 'sync'));
});

test('新加入的固定檔：存在的以目前內容鎖定；不存在的未鎖定並說明；連結、過大、連結上層一律拒絕', () => {
  const fixedSource = () => source({ mutate: dir => editConventions({ dir, mutate: value => { value.fixed = ['LICENSE']; } }) });
  const present = project({ files: { LICENSE: 'MIT\n' } });
  const locked = upgrade({ root: present, from: fixedSource(), args: ['--yes'] });
  assert.equal(locked.status, 0, locked.stdout);
  assert.ok(locked.report.notes.includes('新加入的固定檔 LICENSE 以專案目前內容鎖定'));
  assert.match(Object.keys(readJson(join(present, '.studio/lock.json')).fixed as object).join(), /LICENSE/);

  const absent = project();
  const missing = upgrade({ root: absent, from: fixedSource(), args: ['--yes'] });
  assert.equal(missing.status, 1, missing.stdout);
  assert.ok(missing.report.notes.some(note => /新加入的固定檔 LICENSE 不存在或無法核對，未鎖定/.test(note)));
  assert.ok(missing.report.check?.findings.some(finding => finding.rule === 'fixed' && finding.path === 'LICENSE'));

  const linked = project();
  symlinkSync(join(linked, 'apps/api/src/app.module.ts'), join(linked, 'LICENSE'));
  assert.match(assertRejected({ root: linked, from: fixedSource(), before: treeDigest(linked) }).errors[0].message, /無法鎖定（符號連結）/);

  const big = project({ files: { LICENSE: 'a'.repeat(1024 * 1024 + 1) } });
  assert.match(assertRejected({ root: big, from: fixedSource(), before: treeDigest(big) }).errors[0].message, /無法鎖定（超過 1 MiB）/);

  const binary = project();
  writeFileSync(join(binary, 'LICENSE'), Buffer.from([65, 0, 66]));
  assert.match(assertRejected({ root: binary, from: fixedSource(), before: treeDigest(binary) }).errors[0].message, /無法鎖定（含有二進位內容）/);

  const outside = temp();
  put({ dir: outside, path: 'secret.txt', text: 'TOP-SECRET' });
  const parent = project();
  symlinkSync(outside, join(parent, 'p'));
  const withParent = source({ mutate: dir => editConventions({ dir, mutate: value => { value.fixed = ['p/secret.txt']; } }) });
  const rejected = assertRejected({ root: parent, from: withParent, before: treeDigest(parent) });
  assert.match(rejected.errors[0].message, /無法鎖定（上層資料夾是符號連結）/);
  assert.ok(!JSON.stringify(rejected).includes('TOP-SECRET'));
});

test('失敗還原：刪除範本時失敗，本次所有變更（規範、lock、studio.mjs、AGENTS.md、範本）都還原', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const root = project();
  const from = source({ mutate: evolve });
  const locked = join(root, '.studio/recipes/ui-component');
  const before = treeDigest(root);
  chmodSync(locked, 0o555);
  try {
    const result = upgrade({ root, from, args: ['--yes'] });
    assert.equal(result.status, 2, result.stdout);
    assert.equal(result.report.applied, false);
    assert.match(result.report.errors[0].message, /已還原本次所有變更/);
    assert.equal(result.report.errors[0].path, '(寫入)');
    assert.deepEqual(treeDigest(root), before);
  } finally {
    chmodSync(locked, 0o755);
  }
});

test('--json：結束碼 0、1、2 都輸出可解析的報告；文字輸出含標題與結果行', () => {
  const root = project();
  const from = source({ mutate: evolve });
  const ok = upgrade({ root, from });
  assert.equal(ok.status, 0);
  assert.equal(ok.report.errors.length, 0);
  const checkFails = upgrade({
    root: project(),
    from: source({ mutate: dir => editConventions({ dir, mutate: value => { value.content = [...(value.content as unknown[]), { include: 'apps/**/*.ts', forbid: 'AppModule', message: '禁止' }]; } }) }),
    args: ['--yes'],
  });
  assert.equal(checkFails.status, 1);
  assert.equal(checkFails.report.check?.ok, false);
  const rejected = upgrade({ root, from: source({ version: '0.1.0' }) });
  assert.equal(rejected.status, 2);
  assert.ok(rejected.report.errors.length > 0);
  assert.equal(rejected.report.files.length, 0);
  const text = cli({ cwd: root, args: ['upgrade', '--from', from, '--yes'] });
  assert.equal(text.status, 0);
  assert.match(text.stdout, /^studio upgrade：nest-recipes 1\.0\.0 → 1\.1\.0/);
  assert.match(text.stdout, /結果：已套用 \d+ 項變更/);
  assert.match(text.stdout, /studio check：nest-recipes 1\.1\.0/);
  const refused = cli({ cwd: root, args: ['upgrade', '--from', source({ version: '0.1.0' })] });
  assert.equal(refused.status, 2);
  assert.match(refused.stdout, /結果：有 1 個錯誤，未寫入任何檔案/);
});

test('升級後 hook 仍可用：core.hooksPath、pre-commit 權限；違規提交被擋、合規可提交', () => {
  const root = project();
  const from = source({ mutate: evolve });
  assert.equal(upgrade({ root, from, args: ['--yes'] }).status, 0);
  assert.equal(git({ cwd: root, args: ['config', '--get', 'core.hooksPath'] }).trim(), '.studio/hooks');
  assert.equal(statSync(join(root, '.studio/hooks/pre-commit')).mode & 0o777, 0o755);
  put({ dir: root, path: 'apps/api/src/BadName.ts', text: '/** @file 測試。 */\n' });
  git({ cwd: root, args: ['add', '-A'] });
  assert.throws(() => git({ cwd: root, args: ['commit', '-q', '-m', 'bad'] }));
  git({ cwd: root, args: ['rm', '-q', '--cached', 'apps/api/src/BadName.ts'] });
  rmSync(join(root, 'apps/api/src/BadName.ts'));
  put({ dir: root, path: 'apps/api/src/good-name.ts', text: '/** @file 測試。 */\n' });
  git({ cwd: root, args: ['add', '-A'] });
  git({ cwd: root, args: ['commit', '-q', '-m', 'good'] });
});

test('Node 版本不足時 upgrade 結束碼為 2', () => {
  assert.equal(versionGateExitCode({ major: 22, argv: ['upgrade', '--from', 'x'] }), 2);
});

test('--check：有待升級的變更結束碼 1 且完全不寫入；升級後再檢查為 0；被拒絕（錯誤）為 2；--json 與文字都可用', () => {
  const root = project();
  const from = source({ mutate: evolve });
  const before = treeDigest(root);
  const pending = upgrade({ root, from, args: ['--check'] });
  assert.equal(pending.status, 1, pending.stdout);
  assert.equal(pending.report.applied, false);
  assert.equal(pending.report.check, null);
  assert.ok(pending.report.files.length > 0);
  assert.deepEqual(treeDigest(root), before, '--check 不可寫入任何檔案');
  assert.match(cli({ cwd: root, args: ['upgrade', '--from', from, '--check'] }).stdout, /尚未寫入/);

  assert.equal(upgrade({ root, from, args: ['--yes'] }).status, 0);
  const latest = cli({ cwd: root, args: ['upgrade', '--from', from, '--check'] });
  assert.equal(latest.status, 0, latest.stdout);
  assert.match(latest.stdout, /結果：已是最新\n/);
  assert.equal(upgrade({ root, from, args: ['--check'] }).status, 0);

  const refused = upgrade({ root, from: source({ version: '0.9.0' }), args: ['--check'] });
  assert.equal(refused.status, 2, refused.stdout);
  assert.ok(refused.report.errors.length > 0);
});

test('--check 參數：不能與 --yes 同用、只能搭配 upgrade；new 之後的 --check 仍是範本參數', () => {
  const root = project();
  const withYes = cli({ cwd: root, args: ['upgrade', '--from', 'x', '--check', '--yes'] });
  assert.equal(withYes.status, 2);
  assert.match(withYes.stderr, /--check 只檢查不寫入，不能與 --yes 同時使用/);
  const other = cli({ cwd: root, args: ['check', '--check'] });
  assert.equal(other.status, 2);
  assert.match(other.stderr, /--check 只能搭配 upgrade 使用/);
  assert.equal(cli({ cwd: root, args: ['sync', '--check'] }).status, 2);
  const parsed = parseArgs(['new', 'widget', 'demo', '--check']);
  assert.ok(!('error' in parsed));
  if (!('error' in parsed)) assert.deepEqual(parsed.newArgs, ['widget', 'demo', '--check']);
  assert.match(cli({ cwd: root, args: ['help'] }).stdout, /--check\s+只檢查有沒有待升級的變更/);
});

test('同步目標在符號連結資料夾底下：預覽就拒絕（結束碼 2、列出該路徑），不再預覽顯示新增、確認才失敗；專案沒有任何變更', () => {
  const root = project();
  const outside = temp();
  rmSync(join(root, '.claude'), { recursive: true, force: true });
  symlinkSync(outside, join(root, '.claude'), 'dir');
  const from = source({ mutate: evolve });
  const before = treeDigest(root);
  const preview = upgrade({ root, from });
  assert.equal(preview.status, 2, preview.stdout);
  assert.ok(preview.report.errors.some(error => error.path === '.claude/settings.json' && /上層資料夾是符號連結/.test(error.message)), JSON.stringify(preview.report.errors));
  assert.equal(preview.report.applied, false);
  assert.deepEqual(treeDigest(root), before);
  const apply = upgrade({ root, from, args: ['--yes'] });
  assert.equal(apply.status, 2);
  assert.deepEqual(readdirSync(outside), [], '連結目標資料夾不可被寫入');
  assert.deepEqual(treeDigest(root), before);
});

test('來源沒有 sync、專案有 sync：預覽加註說明既有的 AI 規則同步檔案保留但不再管理，且不刪除它們', () => {
  const root = project();
  const from = source({ mutate: dir => editConventions({ dir, mutate: value => { delete value.sync; } }) });
  const result = upgrade({ root, from, args: ['--yes'] });
  assert.equal(result.status, 0, result.stdout);
  assert.ok(result.report.notes.some(note => /來源沒有 sync：專案既有的 AI 規則文件、hook 與 core\.hooksPath 會保留，但不再由 studio 管理與檢查/.test(note)), JSON.stringify(result.report.notes));
  assert.ok(existsSync(join(root, 'AGENTS.md')) && existsSync(join(root, '.studio/hooks/pre-commit')), '既有的同步檔案不可被刪除');
  assert.equal(readJson(join(root, '.studio/conventions.json')).sync, undefined);
  const again = upgrade({ root, from });
  assert.ok(!again.report.notes.some(note => /來源沒有 sync/.test(note)), '專案已沒有 sync，不再重複提示');
});

test('--expect-source：參數檢查；雜湊相符照常預覽與寫入，不符結束碼 2 且完全不寫入', () => {
  for (const value of ['abc', 'A'.repeat(64), 'a'.repeat(63)]) {
    const parsed = parseArgs(['upgrade', '--from', 'x', '--expect-source', value]);
    assert.ok('error' in parsed && /--expect-source/.test(parsed.error), value);
  }
  assert.ok('error' in parseArgs(['upgrade', '--from', 'x', '--expect-source']));
  assert.ok('error' in parseArgs(['check', '--expect-source', 'a'.repeat(64)]));
  const ok = parseArgs(['new', 'widget', 'demo', '--expect-source', 'x']);
  assert.ok(!('error' in ok), 'new 之後的 --expect-source 仍是範本參數');

  const root = project();
  const from = source({ mutate: evolve });
  const read = readUpgradeSource({ from });
  assert.ok(read.value, JSON.stringify(read.errors));
  const hash = sourceDigest(read.value);
  const before = treeDigest(root);
  const matched = upgrade({ root, from, args: ['--expect-source', hash] });
  assert.equal(matched.status, 0, matched.stdout);
  assert.deepEqual(treeDigest(root), before, '預覽不寫入');

  const wrong = upgrade({ root, from, args: ['--expect-source', 'b'.repeat(64), '--yes'] });
  assert.equal(wrong.status, 2, wrong.stdout);
  assert.equal(wrong.report.applied, false);
  assert.match(wrong.report.errors[0].message, /來源內容與指定的雜湊不同/);
  assert.deepEqual(treeDigest(root), before, '雜湊不符時不可寫入任何檔案');

  assert.equal(upgrade({ root, from, args: ['--expect-source', hash, '--yes'] }).status, 0, '雜湊相符時可以套用');
});

/** 宣告 LICENSE 為固定檔且提供內容的來源。 @param input 固定檔內容與版本。 @returns 來源資料夾。 */
function fixedContentSource({ text, version = '1.1.0' }: { text: string; version?: string }): string {
  return source({ version, mutate: dir => { editConventions({ dir, mutate: value => { value.fixed = ['LICENSE']; } }); put({ dir, path: 'LICENSE', text }); } });
}

test('來源提供固定檔內容：專案沒有就新增並以來源內容鎖定，寫入後檢查不再回報缺少固定檔', () => {
  const root = project();
  const from = fixedContentSource({ text: 'MIT v2\n' });
  const preview = upgrade({ root, from });
  assert.equal(preview.status, 0, preview.stdout);
  assert.ok(preview.report.files.some(file => file.path === 'LICENSE' && file.action === 'create' && file.kind === 'fixed'));
  assert.ok(!existsSync(join(root, 'LICENSE')), '預覽不寫入');
  const applied = upgrade({ root, from, args: ['--yes'] });
  assert.equal(applied.status, 0, applied.stdout);
  assert.equal(readFileSync(join(root, 'LICENSE'), 'utf8'), 'MIT v2\n');
  assert.ok(applied.report.notes.includes('新增藍圖固定檔 LICENSE'));
  assert.ok(!applied.report.check?.findings.some(finding => finding.rule === 'fixed'));
  assert.equal((readJson(join(root, '.studio/lock.json')).fixed as Record<string, string>).LICENSE, createHash('sha256').update('MIT v2\n').digest('hex'));
});

test('來源提供固定檔內容：未被改動的舊版固定檔更新為新版；被改動過或原本不是固定檔的同名檔案拒絕且不寫入', () => {
  const locked = project({ conventions: { fixed: ['LICENSE'] }, files: { LICENSE: 'MIT v1\n' } });
  const updated = upgrade({ root: locked, from: fixedContentSource({ text: 'MIT v2\n' }), args: ['--yes'] });
  assert.equal(updated.status, 0, updated.stdout);
  assert.ok(updated.report.files.some(file => file.path === 'LICENSE' && file.action === 'update' && file.kind === 'fixed'));
  assert.equal(readFileSync(join(locked, 'LICENSE'), 'utf8'), 'MIT v2\n');
  assert.ok(updated.report.notes.includes('藍圖固定檔 LICENSE 更新為新版內容'));
  assert.equal(cli({ cwd: locked, args: ['check', '--no-commands'] }).status, 0);

  const tampered = project({ conventions: { fixed: ['LICENSE'] }, files: { LICENSE: 'MIT v1\n' } });
  writeFileSync(join(tampered, 'LICENSE'), '被改過\n');
  assert.match(assertRejected({ root: tampered, from: fixedContentSource({ text: 'MIT v2\n' }), before: treeDigest(tampered) }).errors[0].message, /固定檔已被修改/);

  const own = project({ files: { LICENSE: '專案自己的授權\n' } });
  assert.match(assertRejected({ root: own, from: fixedContentSource({ text: 'MIT v2\n' }), before: treeDigest(own) }).errors[0].message, /專案已有同名檔案/);

  const same = project({ files: { LICENSE: 'MIT v2\n' } });
  const kept = upgrade({ root: same, from: fixedContentSource({ text: 'MIT v2\n' }), args: ['--yes'] });
  assert.equal(kept.status, 0, kept.stdout);
  assert.ok(!kept.report.files.some(file => file.path === 'LICENSE'), '內容相同不寫入，只鎖定');
  assert.ok(Object.hasOwn(readJson(join(same, '.studio/lock.json')).fixed as object, 'LICENSE'));
});

test('來源提供固定檔內容：只有固定檔不同時，版本相同仍需提高版本；sourceDigest 涵蓋固定檔', () => {
  const root = project({ conventions: { fixed: ['LICENSE'] }, files: { LICENSE: 'MIT v1\n' } });
  const current = String(readJson(join(root, '.studio/conventions.json')).version);
  const sameVersion = fixedContentSource({ text: 'MIT v2\n', version: current });
  editConventions({ dir: sameVersion, mutate: value => { Object.assign(value, { exceptions: readJson(join(root, '.studio/conventions.json')).exceptions, variables: { team: 'core' }, ignore: ['tmp/**'] }); } });
  assert.match(assertRejected({ root, from: sameVersion, before: treeDigest(root) }).errors[0].message, /規範或功能範本內容不同/);

  const from = fixedContentSource({ text: 'MIT v2\n' });
  const read = readUpgradeSource({ from });
  assert.ok(read.value, JSON.stringify(read.errors));
  assert.equal(read.value.fixed.get('LICENSE'), 'MIT v2\n');
  const changed = fixedContentSource({ text: 'MIT v3\n' });
  assert.notEqual(sourceDigest(read.value), sourceDigest(readUpgradeSource({ from: changed }).value!));
  assert.equal(sourceDigest({ ...read.value, fixed: new Map() }), sourceDigest({ conventionsText: read.value.conventionsText, recipes: read.value.recipes }), '沒有固定檔時與舊算法相同');
});

test('isFixedSourcePath：.studio 底下、sync 管理的檔案、.git 開頭與不合法路徑都不能由來源帶入（不分大小寫）', () => {
  for (const path of ['.studio/lock.json', '.Studio/lock.json', 'AGENTS.md', 'agents.md', 'CLAUDE.md', '.claude/settings.json', '.Claude/Settings.json', '.gitignore', 'a/.git/config', '../x', 'a//b', 'a b.txt']) {
    assert.equal(isFixedSourcePath(path), false, path);
  }
  for (const path of ['LICENSE', 'apps/api/Api/Infrastructure/Persistence/SnakeCaseNamingConvention.cs', '.claude/agents.md']) assert.equal(isFixedSourcePath(path), true, path);
});

test('來源固定檔的上層資料夾是符號連結時拒絕，不讀取連結指向的內容', () => {
  const outside = temp();
  put({ dir: outside, path: 'secret.txt', text: 'TOP-SECRET' });
  const from = source({ mutate: dir => { editConventions({ dir, mutate: value => { value.fixed = ['p/secret.txt']; } }); symlinkSync(outside, join(dir, 'p')); } });
  const read = readUpgradeSource({ from });
  assert.equal(read.value, null);
  assert.match(read.errors[0].message, /上層資料夾是符號連結/);
  assert.ok(!JSON.stringify(read).includes('TOP-SECRET'));
});

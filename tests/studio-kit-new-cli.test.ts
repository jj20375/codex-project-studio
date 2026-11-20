/** @file 打包 studio.mjs 後在暫存專案實際執行 new：列出範本、預覽不寫入、--yes 寫入與自動檢查、衝突、未核准、參數錯誤。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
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

/** 測試用範本：一個檔案、一個可選測試檔、一段可插入與一段找不到目標的插入。 */
const widget = {
  schemaVersion: 1, id: 'widget', name: '元件', description: '建立元件並匯出',
  params: {
    route: { type: 'string', default: '{{name.kebab}}', pattern: '^[a-z0-9-]+$', description: '路由' },
    withTests: { type: 'boolean', default: false, description: '產生測試' },
  },
  files: [
    { template: 'widget.ts.tpl', target: 'src/{{name.kebab}}.ts' },
    { template: 'widget.test.ts.tpl', target: 'src/{{name.kebab}}-test.ts', when: 'withTests' },
  ],
  inserts: [
    { target: 'src/index.ts', marker: 'studio:exports', text: "export * from './{{name.kebab}}';" },
    { target: 'src/missing.ts', marker: 'studio:none', text: 'x' },
  ],
  next: ['記得更新 {{name.pascal}} 文件'],
};
/** 產出缺少檔頭、寫入後檢查必定失敗的範本。 */
const bad = { schemaVersion: 1, id: 'bad', name: '壞範本', description: '產生不符規範的檔案', files: [{ template: 'bad.ts.tpl', target: 'src/{{name.kebab}}.ts' }] };

/** 建立已 lock 的暫存專案。 @param input 是否放入範本。 @returns 專案根目錄。 */
async function project({ recipes = true }: { recipes?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'studio-new-'));
  temps.push(root);
  const files: Record<string, string> = {
    '.studio/conventions.json': JSON.stringify({
      schemaVersion: 1, name: 'demo', version: '1.0.0',
      naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }],
      headers: [{ include: 'src/**/*.ts', pattern: '^/\\*\\* @file', message: '缺少 @file 檔頭' }],
    }),
    'src/index.ts': '/** @file 匯出。 */\n// studio:exports\n',
  };
  if (recipes) {
    Object.assign(files, {
      '.studio/recipes/widget/recipe.json': JSON.stringify(widget),
      '.studio/recipes/widget/widget.ts.tpl': "/** @file {{name.pascal}} 元件。 */\nexport const {{name.camel}}Route = '{{param.route}}';\n",
      '.studio/recipes/widget/widget.test.ts.tpl': '/** @file {{name.pascal}} 測試。 */\nexport {};\n',
      '.studio/recipes/bad/recipe.json': JSON.stringify(bad),
      '.studio/recipes/bad/bad.ts.tpl': 'export const x = 1;\n',
    });
  }
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  assert.equal(cli({ cwd: root, args: ['lock'] }).status, 0);
  return root;
}
/** 執行打包後的 CLI，關閉色彩以便比對文字。 @param input 工作目錄與參數。 @returns 結束碼與輸出。 */
function cli({ cwd, args }: { cwd: string; args: string[] }) {
  const result = spawnSync(process.execPath, [studio, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
/** 執行 new --json 並解析報告。 @param input 工作目錄與參數。 @returns 結束碼與報告。 */
function newJson({ cwd, args }: { cwd: string; args: string[] }) {
  const result = cli({ cwd, args: ['new', ...args, '--json'] });
  return { status: result.status, report: JSON.parse(result.stdout) };
}

test('new --list 列出範本與參數；沒有範本時說明', async () => {
  const root = await project();
  const text = cli({ cwd: root, args: ['new', '--list'] });
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /widget  元件：建立元件並匯出/);
  assert.match(text.stdout, /--with-tests \/ --no-with-tests（預設 false）產生測試/);
  const json = JSON.parse(cli({ cwd: root, args: ['new', '--list', '--json'] }).stdout);
  assert.deepEqual(json.recipes.map((entry: { id: string }) => entry.id), ['bad', 'widget']);
  assert.deepEqual(json.errors, []);
  const empty = await project({ recipes: false });
  assert.equal(cli({ cwd: empty, args: ['new', '--list'] }).stdout, '此專案沒有範本\n');
  assert.match(cli({ cwd: root, args: ['--help'] }).stdout, /new {2,}/);
});

test('預覽不寫入；--yes 寫入、插入、自動檢查並列出手動項目與提示', async () => {
  const root = await project();
  const preview = newJson({ cwd: root, args: ['widget', 'customer-orders', '--route', 'orders'] });
  assert.equal(preview.status, 0);
  assert.equal(preview.report.applied, false);
  assert.deepEqual(preview.report.create, ['src/customer-orders.ts']);
  assert.deepEqual(preview.report.modify.map((item: { path: string }) => item.path), ['src/index.ts']);
  assert.equal(preview.report.manual[0].reason, '找不到目標檔案');
  assert.equal(existsSync(join(root, 'src/customer-orders.ts')), false);

  const applied = newJson({ cwd: root, args: ['widget', 'customer-orders', '--route', 'orders', '--with-tests', '--yes'] });
  assert.equal(applied.status, 0, JSON.stringify(applied.report));
  assert.equal(applied.report.applied, true);
  assert.equal(applied.report.check.ok, true);
  assert.deepEqual(applied.report.next, ['記得更新 CustomerOrders 文件']);
  assert.equal(readFileSync(join(root, 'src/customer-orders.ts'), 'utf8'), "/** @file CustomerOrders 元件。 */\nexport const customerOrdersRoute = 'orders';\n");
  assert.ok(existsSync(join(root, 'src/customer-orders-test.ts')));
  assert.equal(readFileSync(join(root, 'src/index.ts'), 'utf8'), "/** @file 匯出。 */\nexport * from './customer-orders';\n// studio:exports\n");
  const text = cli({ cwd: root, args: ['new', 'widget', 'other-widget', '--yes'] });
  assert.equal(text.status, 0);
  assert.match(text.stdout, /結果：已新增 1 個檔案、插入 1 處/);
});

test('--yes 遇到既有檔案時不寫入任何檔案', async () => {
  const root = await project();
  assert.equal(newJson({ cwd: root, args: ['widget', 'orders', '--yes'] }).status, 0);
  const index = readFileSync(join(root, 'src/index.ts'), 'utf8');
  const again = newJson({ cwd: root, args: ['widget', 'orders', '--yes'] });
  assert.equal(again.status, 1);
  assert.deepEqual(again.report.conflicts, ['src/orders.ts']);
  assert.equal(again.report.applied, false);
  assert.equal(readFileSync(join(root, 'src/index.ts'), 'utf8'), index);
});

test('範本在 lock 之後被修改時拒絕產生，check 也回報', async () => {
  const root = await project();
  await writeFile(join(root, '.studio/recipes/widget/widget.ts.tpl'), 'changed\n');
  const { status, report } = newJson({ cwd: root, args: ['widget', 'orders', '--yes'] });
  assert.equal(status, 2);
  assert.deepEqual(report.errors.map((error: { path: string }) => error.path), ['.studio/recipes/widget/widget.ts.tpl']);
  assert.equal(existsSync(join(root, 'src/orders.ts')), false);
  const check = JSON.parse(cli({ cwd: root, args: ['check', '--json'] }).stdout);
  assert.ok(check.findings.some((finding: { rule: string; path: string }) => finding.rule === 'lock' && finding.path === '.studio/recipes/widget/widget.ts.tpl'));
});

test('new --list 在範本未核准時仍輸出 { recipes, errors } 並以結束碼 2 結束', async () => {
  const root = await project();
  await writeFile(join(root, '.studio/recipes/widget/widget.ts.tpl'), 'changed\n');
  const json = cli({ cwd: root, args: ['new', '--list', '--json'] });
  assert.equal(json.status, 2);
  const parsed = JSON.parse(json.stdout);
  assert.deepEqual(parsed.recipes, []);
  assert.ok(parsed.errors.length > 0);
  const text = cli({ cwd: root, args: ['new', '--list'] });
  assert.equal(text.status, 2);
  assert.match(text.stdout, /✗ 範本設定錯誤  \.studio\/recipes\/widget\/widget\.ts\.tpl/);
});

test('參數錯誤、名稱錯誤、範本不存在與缺少參數都以結束碼 2 回報', async () => {
  const root = await project();
  const paths = (args: string[]) => {
    const { status, report } = newJson({ cwd: root, args });
    assert.equal(status, 2, args.join(' '));
    return report.errors.map((error: { path: string }) => error.path);
  };
  assert.deepEqual(paths(['widget', 'orders', '--route', 'Bad Route']), ['--route']);
  assert.deepEqual(paths(['widget', 'orders', '--color', 'red']), ['--color']);
  assert.deepEqual(paths(['widget', 'Bad_Name']), ['(功能名稱)']);
  assert.deepEqual(paths(['widget']), ['(參數)']);
  const missing = newJson({ cwd: root, args: ['nope', 'orders'] });
  assert.match(missing.report.errors[0].message, /可用範本：bad、widget/);
});

test('產出不符規範時檔案已寫入，但以結束碼 1 回報檢查問題', async () => {
  const root = await project();
  const { status, report } = newJson({ cwd: root, args: ['bad', 'orders', '--yes'] });
  assert.equal(status, 1);
  assert.equal(report.applied, true);
  assert.equal(report.check.ok, false);
  assert.deepEqual(report.check.findings.map((finding: { rule: string; path: string }) => [finding.rule, finding.path]), [['headers', 'src/orders.ts']]);
});

test('寫入後的檢查只看本次新增或修改的檔案，既有的違規檔案不影響結果', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-new-'));
  temps.push(root);
  const files: Record<string, string> = {
    '.studio/conventions.json': JSON.stringify({
      schemaVersion: 1, name: 'demo', version: '1.0.0',
      headers: [{ include: 'src/**/*.ts', pattern: '^/\\*\\* @file', message: '缺少 @file 檔頭' }],
    }),
    'src/Bad.ts': 'export const bad = 1;\n',
    'src/index.ts': '/** @file 匯出。 */\n// studio:exports\n',
    '.studio/recipes/widget/recipe.json': JSON.stringify({ ...widget, inserts: [], next: [] }),
    '.studio/recipes/widget/widget.ts.tpl': "/** @file {{name.pascal}} 元件。 */\nexport const {{name.camel}}Route = '{{param.route}}';\n",
    '.studio/recipes/widget/widget.test.ts.tpl': '/** @file {{name.pascal}} 測試。 */\nexport {};\n',
  };
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  assert.equal(cli({ cwd: root, args: ['lock'] }).status, 0);
  assert.equal(cli({ cwd: root, args: ['check', '--no-commands', '--json'] }).status, 1, '既有違規檔案確實會被完整檢查抓到');
  const { status, report } = newJson({ cwd: root, args: ['widget', 'orders', '--yes'] });
  assert.equal(status, 0, JSON.stringify(report));
  assert.equal(report.applied, true);
  assert.equal(report.check.ok, true);
});

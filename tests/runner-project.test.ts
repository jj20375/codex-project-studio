/** @file 驗證 runner 的專案驗收、功能清單與功能骨架：真實建置 studio.mjs，在暫存工作區用 nest-recipes 範本建案後操作；只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createProject } from '../apps/runner/src/project-builder';
import { checkProject, listRecipes, projectRoot, runNew } from '../apps/runner/src/project-studio';
import { runSafe, SafeError, studioBinary } from '../apps/runner/src/studio-runner';
import { buildTestStudio, readTree, tempWorkspace } from './blueprint-test-utils';

/** 範本來源資料夾。 */
const source = 'tests/fixtures/studio-kit/nest-recipes';
/** 建案時由 runner 產生、不可由藍圖提供的檔案。 */
const generated = ['.studio/lock.json', '.studio/studio.mjs', '.studio/hooks'];

/** 測試用暫存工作區。 */
let workspace: { dir: string; cleanup: () => Promise<void> };
before(async () => {
  await buildTestStudio();
  workspace = await tempWorkspace();
});
after(async () => { await workspace.cleanup(); });

/** 以全新 session 建案。 @returns session 識別碼與專案路徑。 */
async function create() {
  const sessionId = randomUUID();
  await createProject({ workspace: workspace.dir, value: { sessionId, files: await readTree({ dir: source, exclude: generated }) } });
  return { sessionId, project: join(workspace.dir, sessionId, 'project') };
}

/** 斷言 promise 以指定訊息的 SafeError 失敗。 @param input 工作與預期訊息（子字串）。 */
async function rejectsSafe({ run, message }: { run: Promise<unknown>; message: string }) {
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof SafeError, String(error));
    assert.ok(error.message.includes(message), error.message);
    assert.ok(!error.message.includes(workspace.dir), error.message);
    return true;
  });
}

type Report = { ok: boolean; findings: Array<{ rule: string }> };

test('checkProject：乾淨專案通過，違規檔案出現 naming，竄改規範出現 lock', async () => {
  const { sessionId, project } = await create();
  const clean = await checkProject({ workspace: workspace.dir, sessionId }) as Report;
  assert.equal(clean.ok, true);
  await writeFile(join(project, 'apps/api/src/modules/status/StatusExtra.controller.ts'), '/** @file 違規命名。 */\nexport {};\n');
  const naming = await checkProject({ workspace: workspace.dir, sessionId }) as Report;
  assert.equal(naming.ok, false);
  assert.ok(naming.findings.some(finding => finding.rule === 'naming'), JSON.stringify(naming));
  await rm(join(project, 'apps/api/src/modules/status/StatusExtra.controller.ts'));
  const conventions = join(project, '.studio/conventions.json');
  await writeFile(conventions, JSON.stringify({ ...JSON.parse(await readFile(conventions, 'utf8')), description: '被竄改' }, null, 2));
  const locked = await checkProject({ workspace: workspace.dir, sessionId }) as Report;
  assert.ok(locked.findings.some(finding => finding.rule === 'lock'), JSON.stringify(locked));
});

test('listRecipes：回傳範本與參數；範本被破壞時 errors 非空', async () => {
  const { sessionId, project } = await create();
  const list = await listRecipes({ workspace: workspace.dir, sessionId });
  const ids = list.recipes.map(recipe => recipe.id);
  assert.ok(ids.includes('api-module') && ids.includes('ui-component'), ids.join());
  assert.deepEqual(list.errors, []);
  const apiModule = list.recipes.find(recipe => recipe.id === 'api-module');
  assert.deepEqual(Object.keys(apiModule!.params).sort(), ['route', 'withTests']);
  await rm(join(project, '.studio/recipes/api-module/controller.ts.tpl'));
  const broken = await listRecipes({ workspace: workspace.dir, sessionId });
  assert.ok(broken.errors.length > 0);
});

test('runNew 預覽：回傳清單與指紋，不寫入檔案', async () => {
  const { sessionId, project } = await create();
  const result = await runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: {} });
  assert.match(result.digest, /^[0-9a-f]{64}$/);
  assert.equal(result.report.applied, false);
  assert.ok(result.report.create.includes('apps/api/src/modules/orders/orders.controller.ts'), result.report.create.join());
  assert.equal(existsSync(join(project, 'apps/api/src/modules/orders')), false);
  assert.equal(existsSync(join(project, 'tests/orders.service.test.ts')), false);
  assert.doesNotMatch(await readFile(join(project, 'apps/api/src/app.module.ts'), 'utf8'), /OrdersModule/);
  // 同樣輸入的指紋穩定
  assert.equal((await runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: {} })).digest, result.digest);
  // 參數改變會改變清單與指紋
  assert.notEqual((await runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: { withTests: false } })).digest, result.digest);
});

test('runNew 套用：正確指紋寫入檔案、插入生效且檢查通過', async () => {
  const { sessionId, project } = await create();
  const preview = await runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: {} });
  const applied = await runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: {}, digest: preview.digest });
  assert.equal(applied.report.applied, true);
  assert.equal(applied.report.check?.ok, true, JSON.stringify(applied.report.check));
  assert.ok(existsSync(join(project, 'apps/api/src/modules/orders/orders.controller.ts')));
  assert.match(await readFile(join(project, 'apps/api/src/app.module.ts'), 'utf8'), /OrdersModule/);
  assert.equal((await checkProject({ workspace: workspace.dir, sessionId }) as Report).ok, true);
});

test('runNew 套用但指紋不符：拒絕且不寫入，並帶 stale-digest 錯誤代碼；其他 SafeError 沒有代碼', async () => {
  const { sessionId, project } = await create();
  await rejectsSafe({
    run: runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: {}, digest: 'a'.repeat(64) }),
    message: '功能清單已變更',
  });
  await assert.rejects(
    runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: {}, digest: 'a'.repeat(64) }),
    (error: unknown) => error instanceof SafeError && error.code === 'stale-digest',
  );
  await assert.rejects(
    runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: { other: 'x' } }),
    (error: unknown) => error instanceof SafeError && error.code === undefined,
  );
  assert.equal(new SafeError('一般錯誤').code, undefined);
  assert.equal(existsSync(join(project, 'apps/api/src/modules/orders')), false);
});

test('runNew 參數驗證：未宣告、以 - 開頭、型別不符、名稱不合法全部拒絕', async () => {
  const { sessionId, project } = await create();
  /** 預覽輸入的簡寫。 */
  const run = ({ recipe = 'api-module', name = 'orders', params = {} }: { recipe?: string; name?: string; params?: Record<string, string | boolean> }) => runNew({ workspace: workspace.dir, sessionId, recipe, name, params });
  await rejectsSafe({ run: run({ params: { other: 'x' } }), message: '不支援的參數：other' });
  await rejectsSafe({ run: run({ params: { yes: true } }), message: '不支援的參數：yes' });
  await rejectsSafe({ run: run({ params: { route: '--yes' } }), message: 'route' });
  await rejectsSafe({ run: run({ params: { route: '-x' } }), message: 'route' });
  await rejectsSafe({ run: run({ params: { route: 'a\nb' } }), message: 'route' });
  await rejectsSafe({ run: run({ params: { route: 'x'.repeat(201) } }), message: 'route' });
  await rejectsSafe({ run: run({ params: { route: true } }), message: 'route' });
  await rejectsSafe({ run: run({ params: { withTests: 'yes' } }), message: 'withTests' });
  await rejectsSafe({ run: run({ name: 'Orders' }), message: '名稱' });
  await rejectsSafe({ run: run({ name: 'a/b' }), message: '名稱' });
  await rejectsSafe({ run: run({ name: '--yes' }), message: '名稱' });
  await rejectsSafe({ run: run({ recipe: 'API' }), message: '範本' });
  await rejectsSafe({ run: run({ recipe: 'nope' }), message: '找不到此功能範本' });
  assert.equal(existsSync(join(project, 'apps/api/src/modules/orders')), false);
});

test('runNew enum 參數：值不在清單內拒絕', async () => {
  const { sessionId, project } = await create();
  await writeFile(join(project, '.studio/recipes/ui-component/recipe.json'), JSON.stringify({
    ...JSON.parse(await readFile(join(project, '.studio/recipes/ui-component/recipe.json'), 'utf8')),
    params: { tone: { type: 'enum', values: ['plain', 'bold'], default: 'plain', description: '語氣' } },
  }));
  // 範本被改動後 lock 不符，studio 會拒絕載入，所以這裡改驗證 runner 自己的檢查：重新 lock 才能列出範本
  const locked = await runSafe({ command: process.execPath, args: [await studioBinary(), 'lock', '--root', project], cwd: project, timeoutMs: 30_000 });
  assert.equal(locked.code, 0, locked.stdout + locked.stderr);
  await rejectsSafe({ run: runNew({ workspace: workspace.dir, sessionId, recipe: 'ui-component', name: 'card', params: { tone: 'loud' } }), message: 'tone' });
  const ok = await runNew({ workspace: workspace.dir, sessionId, recipe: 'ui-component', name: 'card', params: { tone: 'bold' } });
  assert.equal(ok.report.params.tone, 'bold');
});

test('runNew 套用到已存在的同名檔案：回報衝突、不寫入、不覆蓋', async () => {
  const { sessionId, project } = await create();
  const existing = join(project, 'apps/api/src/modules/orders/orders.controller.ts');
  await mkdir(join(project, 'apps/api/src/modules/orders'), { recursive: true });
  await writeFile(existing, '/** @file 既有檔案。 */\nexport {};\n');
  const preview = await runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: {} });
  assert.ok(preview.report.conflicts.length > 0);
  const applied = await runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: {}, digest: preview.digest });
  assert.equal(applied.report.applied, false);
  assert.ok(applied.report.conflicts.length > 0);
  assert.equal(await readFile(existing, 'utf8'), '/** @file 既有檔案。 */\nexport {};\n');
  assert.equal(existsSync(join(project, 'apps/api/src/modules/orders/orders.service.ts')), false);
});

test('專案不存在或 project 是符號連結：找不到有效的專案工作區', async () => {
  const missing = randomUUID();
  await rejectsSafe({ run: checkProject({ workspace: workspace.dir, sessionId: missing }), message: '找不到有效的專案工作區' });
  await rejectsSafe({ run: listRecipes({ workspace: workspace.dir, sessionId: missing }), message: '找不到有效的專案工作區' });
  await rejectsSafe({ run: runNew({ workspace: workspace.dir, sessionId: missing, recipe: 'api-module', name: 'orders', params: {} }), message: '找不到有效的專案工作區' });
  const { sessionId, project } = await create();
  const target = join(workspace.dir, 'elsewhere');
  await rm(project, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  await symlink(target, project);
  await rejectsSafe({ run: projectRoot({ workspace: workspace.dir, sessionId }), message: '找不到有效的專案工作區' });
  await rejectsSafe({ run: checkProject({ workspace: workspace.dir, sessionId }), message: '找不到有效的專案工作區' });
});

test('runNew 預覽：參數違反範本 pattern 時回傳 errors，不寫入；以該指紋套用同樣拒絕且不寫入', async () => {
  const { sessionId, project } = await create();
  const preview = await runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: { route: 'Foo/Bar' } });
  assert.ok(preview.report.errors.length > 0, JSON.stringify(preview.report));
  assert.equal(preview.report.applied, false);
  assert.match(preview.digest, /^[0-9a-f]{64}$/);
  assert.equal(existsSync(join(project, 'apps/api/src/modules/orders')), false);
  const applied = await runNew({ workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'orders', params: { route: 'Foo/Bar' }, digest: preview.digest });
  assert.equal(applied.report.applied, false);
  assert.ok(applied.report.errors.length > 0);
  assert.equal(existsSync(join(project, 'apps/api/src/modules/orders')), false);
  assert.doesNotMatch(await readFile(join(project, 'apps/api/src/app.module.ts'), 'utf8'), /OrdersModule/);
});

test('runNew 預覽：缺少必填參數時回傳 errors，套用同樣拒絕且不寫入', async () => {
  const { sessionId, project } = await create();
  const recipePath = join(project, '.studio/recipes/ui-component/recipe.json');
  const recipe = JSON.parse(await readFile(recipePath, 'utf8'));
  await writeFile(recipePath, JSON.stringify({ ...recipe, params: { ...recipe.params, owner: { type: 'string', description: '負責人（必填）' } } }));
  // 範本被改動後 lock 不符，studio 會拒絕載入，重新 lock 才能列出範本
  const locked = await runSafe({ command: process.execPath, args: [await studioBinary(), 'lock', '--root', project], cwd: project, timeoutMs: 30_000 });
  assert.equal(locked.code, 0, locked.stdout + locked.stderr);
  const preview = await runNew({ workspace: workspace.dir, sessionId, recipe: 'ui-component', name: 'card', params: {} });
  assert.ok(preview.report.errors.length > 0, JSON.stringify(preview.report));
  assert.equal(preview.report.applied, false);
  const before = await readTree({ dir: project, exclude: [] });
  const applied = await runNew({ workspace: workspace.dir, sessionId, recipe: 'ui-component', name: 'card', params: {}, digest: preview.digest });
  assert.equal(applied.report.applied, false);
  assert.ok(applied.report.errors.length > 0);
  assert.deepEqual(await readTree({ dir: project, exclude: [] }), before);
});

/** @file 驗證藍圖（studio-kit 格式）從宣告驗證、發布試建、建案展開到版本比較的關鍵路徑；runner 以真實函式經 fetch mock 呼叫，測試只操作暫存資料。 */
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, before, test, type TestContext } from 'node:test';
import { z } from 'zod';
import { LocalFiles } from '../scripts/local-files/store.mjs';
import { buildTestStudio } from './blueprint-test-utils';

/** 沙盒執行的替身：一律成功，讓試建的檢查指令都視為通過（實際沙盒行為在 runner-blueprint-commands.test.ts 驗證）。 */
const passingExec = async () => ({ exitCode: 0, stdout: '', stderr: '' });

/** 範例藍圖資料夾。 */
const sample = 'blueprints/astro-nestjs';
/** 所有測試共用的暫存根目錄（API 資料、工作區、本機檔案服務狀態都在這裡）。 */
let temp: string;
/** 已載入的 API 模組；環境變數必須先於 config 載入設定。 */
let api: Awaited<ReturnType<typeof load>>;

/** 設定環境變數後才載入 API 模組（config 在載入時一次解析）。 @returns 測試用到的 API 模組。 */
async function load() {
  const { config } = await import('../apps/api/src/config');
  const { Template, Session } = await import('../apps/api/src/db');
  const blueprints = await import('../apps/api/src/blueprints');
  const projects = await import('../apps/api/src/project-blueprints');
  const validation = await import('../apps/api/src/blueprint-validation');
  const { catalog } = await import('../apps/api/src/capability-catalog');
  const { rpc, transport } = await import('../apps/api/src/runner');
  const runner = await import('../apps/runner/src/project-builder');
  const { SafeError } = await import('../apps/runner/src/studio-runner');
  return { config, Template, Session, ...blueprints, ...projects, ...validation, catalog, rpc, transport, runner, SafeError };
}

before(async () => {
  await buildTestStudio();
  temp = await realpath(await mkdtemp(join(tmpdir(), 'blueprint-release-')));
  // runner 的試建暫存資料夾建在 os.tmpdir()；改到私有資料夾，避免與同時執行的 runner 測試（會比對系統暫存資料夾）互相干擾
  await mkdir(join(temp, 'tmp'));
  process.env.TMPDIR = join(temp, 'tmp');
  for (const [key, value] of Object.entries({
    DB_PASSWORD: 'test', ADMIN_PASSWORD: 'test-password', SESSION_SECRET: 's'.repeat(32),
    RUNNER_SECRET: 'r'.repeat(32), LOCAL_FILES_SECRET: 'l'.repeat(32), DATA_DIR: join(temp, 'api'), WORKSPACE_DIR: temp,
  })) process.env[key] = value;
  api = await load();
});
after(async () => { await rm(temp, { recursive: true, force: true }); });

test('專案代號展開：{{projectName}} 為 kebab-case，{{projectName.pascal}} 為可當 C# 命名空間的 PascalCase，{{projectName.snake}} 為資料庫名稱用的 snake_case；功能範本的 {{name.*}} 不受影響', () => {
  const text = 'namespace {{projectName.pascal}}.Api; // {{projectName}} {{name.pascal}}';
  assert.equal(api.expandProjectName({ text, name: 'restaurant-pos' }), 'namespace RestaurantPos.Api; // restaurant-pos {{name.pascal}}');
  assert.equal(api.expandProjectName({ text: '{{projectName.pascal}}', name: 'pos2-x9' }), 'Pos2X9');
  assert.equal(api.expandProjectName({ text: '{{projectName.pascal}}', name: 'shop' }), 'Shop');
  assert.equal(api.expandProjectName({ text: 'DB_NAME={{projectName.snake}} USER={{projectName.snake}}_app', name: 'restaurant-pos' }), 'DB_NAME=restaurant_pos USER=restaurant_pos_app', '資料庫名稱用 snake_case');
});

/** 一個測試用的範本：複製來的藍圖資料夾、範本模型，以及已掛上 mock 的 fetch。 */
interface Fixture {
  /** 範本識別碼。 */ templateId: string;
  /** 藍圖來源資料夾（可在測試中改檔）。 */ root: string;
  /** 範本模型，可 set 後模擬能力設定變更。 */ template: InstanceType<typeof api.Template>;
}

/** 複製範例藍圖並模擬外部服務：本機檔案服務走真實的 LocalFiles，runner 的 /rpc 走真實的 createProject／verifyBlueprint（行為與 HTTP 處理相同：SafeError 為 400）。 @param context 測試內容，用於還原 mock。 @returns 範本與來源資料夾。 */
async function fixture(context: TestContext): Promise<Fixture> {
  const templateId = randomUUID();
  const root = join(temp, 'source-' + templateId);
  await cp(sample, root, { recursive: true });
  const template = api.Template.build({ id: templateId, name: '範例藍圖', root, excludes: [], capabilities: {}, version: 1 });
  context.mock.method(api.Template, 'findByPk', async () => template);
  const host = new LocalFiles(join(temp, 'state'));
  /** 長時間專案方法走傳輸層、其餘走全域 fetch，兩者共用同一個模擬。 */
  const respond = async (url: string | URL, options: RequestInit) => {
    const address = String(url);
    const request = JSON.parse(String(options.body));
    try {
      if (address.startsWith(api.config.LOCAL_FILES_URL)) return Response.json(await host.handle(request.method, request.input));
      if (address === api.config.RUNNER_URL + '/rpc') {
        if (request.method === 'runner/verifyBlueprint') return Response.json(await api.runner.verifyBlueprint({ value: request.params, exec: passingExec }));
        if (request.method === 'runner/createProject') return Response.json(await api.runner.createProject({ workspace: temp, value: request.params }));
      }
    } catch (error) {
      const message = error instanceof api.SafeError ? error.message : error instanceof z.ZodError ? '專案操作的參數不正確' : error instanceof Error ? error.message : '失敗';
      return Response.json({ message }, { status: error instanceof api.SafeError || error instanceof z.ZodError ? 400 : 500 });
    }
    throw new Error('未預期的請求：' + address);
  };
  context.mock.method(globalThis, 'fetch', respond);
  context.mock.method(api.transport, 'postLong', ({ url, init }: { url: string; init: { body: string } }) => respond(url, init));
  return { templateId, root, template };
}

/** 讀取並改寫藍圖來源的 conventions.json。 @param input 來源資料夾與改寫函式。 @returns 改寫前的原文，供還原。 */
async function editConventions({ root, change }: { root: string; change: (value: Record<string, unknown>) => void }) {
  const file = join(root, '.studio/conventions.json');
  const original = await readFile(file, 'utf8');
  const value = JSON.parse(original) as Record<string, unknown>;
  change(value);
  await writeFile(file, JSON.stringify(value, null, 2) + '\n');
  return original;
}

/** 發布目錄中已存在的版本檔名。 @param templateId 範本識別碼。 @returns 檔名清單；目錄不存在時為空。 */
async function releaseFiles(templateId: string) {
  return readdir(join(api.config.DATA_DIR, 'blueprints', templateId)).catch(() => [] as string[]);
}

test('藍圖宣告驗證：必須有 conventions.json，拒絕系統產生的路徑與舊格式', async () => {
  const manifest = JSON.parse(await readFile(join(sample, 'architecture.blueprint.json'), 'utf8')) as { version: string; files: string[]; modules: Record<string, { version: string; files: string[] }> };
  assert.ok(api.blueprintSchema.safeParse(manifest).success, '範例藍圖本身必須通過驗證');
  const reject = (value: unknown, pattern: RegExp, label: string) => {
    const result = api.blueprintSchema.safeParse(value);
    assert.equal(result.success, false, label);
    assert.match(result.error!.issues.map(issue => issue.message).join('；'), pattern, label);
  };
  reject({ ...manifest, files: manifest.files.filter(path => path !== '.studio/conventions.json') }, /conventions\.json/, '缺少 conventions');
  for (const path of ['.studio/lock.json', '.studio/hooks/pre-commit', '.studio/studio.mjs', '.Studio/Hooks/x', '.STUDIO/LOCK.JSON']) {
    reject({ ...manifest, files: [...manifest.files, path] }, /由系統產生/, path);
    reject({ ...manifest, modules: { 'public-site': { version: '1.0.0', files: [path] } } }, /由系統產生/, '模組內 ' + path);
  }
  reject({ ...manifest, files: [...manifest.files, 'architecture.blueprint.json'] }, /系統保留/, '宣告本身');
  reject({ version: manifest.version, files: manifest.files, modules: {}, generators: [], rules: { directories: [] }, exceptions: [] }, /generators|rules|exceptions|Unrecognized/, '舊格式欄位');
  assert.ok(api.blueprintSchema.safeParse({ ...manifest, files: [...manifest.files, '.studio/hooks.md'] }).success, '名稱相近但不在保留路徑下的檔案可列入');
});

test('藍圖分層與內建能力：缺少的分層專屬能力不提供、內建能力一律必要且可建立、純前端不附標準資料表，不合理的宣告被拒絕', () => {
  const manifest = { version: '1.0.0', files: ['.studio/conventions.json'], modules: {} };
  const full = api.publishedItems({ manifest: { ...manifest, baseline: ['auth-login', 'audit-log', 'permissions'], modules: { 'multi-tenant': { version: '1.0.0', files: ['x.cs'] } } }, levels: { 'auth-login': 'off' } });
  const byId = (items: typeof full, id: string) => items.find(item => item.id === id);
  assert.deepEqual([byId(full, 'auth-login')?.level, byId(full, 'auth-login')?.status], ['required', 'ready'], '內建能力不受範本「不提供」影響');
  assert.equal(byId(full, 'multi-tenant')?.status, 'ready');
  assert.equal(byId(full, 'controlled-files')?.status, 'rules_ready', '沒有附程式的能力維持原狀');
  assert.ok(byId(full, 'data-naming') && byId(full, 'reusable-ui'));

  const frontend = api.publishedItems({ manifest: { ...manifest, layers: ['frontend'] } });
  assert.equal(byId(frontend, 'data-naming'), undefined, '純前端不提供資料庫命名');
  assert.ok(byId(frontend, 'reusable-ui'));
  assert.ok(frontend.every(item => !item.dataModel), '純前端不附標準資料表');
  const backend = api.publishedItems({ manifest: { ...manifest, layers: ['backend'] } });
  assert.equal(byId(backend, 'reusable-ui'), undefined, '純後端不提供 UI 元件化');
  assert.ok(byId(backend, 'auth-login')?.dataModel?.length, '純後端保留標準資料表');

  assert.match(api.blueprintScopeProblem({ ...manifest, baseline: ['naming-zh'] }) ?? '', /模組、資料庫、部署或交付/);
  assert.match(api.blueprintScopeProblem({ ...manifest, baseline: ['multi-tenant'], modules: { 'multi-tenant': { version: '1.0.0', files: ['x'] } } }) ?? '', /不可再列為選配模組/);
  assert.match(api.blueprintScopeProblem({ ...manifest, layers: ['backend'], modules: { 'reusable-ui': { version: '1.0.0', files: ['x'] } } }) ?? '', /只適用於前端/);
  assert.equal(api.blueprintScopeProblem({ ...manifest, layers: ['frontend'], baseline: ['auth-login', 'permissions'] }), undefined);
  for (const value of [{ ...manifest, layers: [] }, { ...manifest, layers: ['backend', 'backend'] }, { ...manifest, layers: ['mobile'] }, { ...manifest, baseline: ['auth-login', 'auth-login'] }]) {
    assert.equal(api.blueprintSchema.safeParse(value).success, false, JSON.stringify(value));
  }
});
test('injectGuidelines：寫入 guidelines、保留其他欄位並以換行結尾，非 JSON 物件時丟錯', () => {
  const guidelines = [{ id: 'naming-zh', name: '繁體中文', rules: ['用繁體中文'], verification: ['抽查'] }];
  const text = api.injectGuidelines({ text: JSON.stringify({ schemaVersion: 1, name: 'demo', guidelines: [{ id: 'old', name: 'x', rules: [], verification: [] }] }), guidelines });
  assert.ok(text.endsWith('\n') && !text.endsWith('\n\n'));
  assert.deepEqual(JSON.parse(text), { schemaVersion: 1, name: 'demo', guidelines });
  assert.equal(text, JSON.stringify({ schemaVersion: 1, name: 'demo', guidelines }, null, 2) + '\n');
  assert.deepEqual(JSON.parse(api.injectGuidelines({ text: '{}', guidelines: [] })), { guidelines: [] });
  for (const bad of ['[]', 'null', '"x"', '3', '{ 不是 JSON']) {
    assert.throws(() => api.injectGuidelines({ text: bad, guidelines }), /conventions\.json/, bad);
  }
});

test('預覽與發布：預覽經 runner 試建並回傳範本，建置失敗與版本不符都不寫入發布檔', async context => {
  const { templateId, root } = await fixture(context);
  const preview = await api.previewBlueprint(templateId);
  assert.deepEqual(preview.recipes.map(recipe => recipe.id).sort(), ['api-module', 'ui-component']);
  for (const recipe of preview.recipes) assert.deepEqual(Object.keys(recipe).sort(), ['description', 'id', 'name']);
  assert.ok(!('generators' in preview) && !('exceptions' in preview));
  assert.ok(preview.files.includes('.studio/conventions.json'));
  const draft = await api.readBlueprintDraft(templateId);
  assert.equal(preview.digest, draft.digest);

  // conventions 的 version 必須等於藍圖版本
  const original = await editConventions({ root, change: value => { value.version = '9.9.9'; } });
  await assert.rejects(api.readBlueprintDraft(templateId), /version 必須等於藍圖版本/);
  await writeFile(join(root, '.studio/conventions.json'), original);
  // 不是 JSON 物件
  await writeFile(join(root, '.studio/conventions.json'), '[]');
  await assert.rejects(api.readBlueprintDraft(templateId), /conventions\.json/);
  await writeFile(join(root, '.studio/conventions.json'), original);

  // 規範內有非法正規式：預覽與發布都被試建擋下
  await editConventions({ root, change: value => { (value.headers as Array<{ pattern: string }>)[0].pattern = '('; } });
  await assert.rejects(api.previewBlueprint(templateId), (error: unknown) => {
    assert.match((error as Error).message, /藍圖建置失敗/);
    assert.ok(!(error as Error).message.includes(temp), '訊息不可含路徑');
    return true;
  });
  const broken = await api.readBlueprintDraft(templateId);
  await assert.rejects(api.publishBlueprint({ id: templateId, digest: broken.digest }), /藍圖建置失敗/);
  assert.deepEqual(await releaseFiles(templateId), []);
  await writeFile(join(root, '.studio/conventions.json'), original);

  // 版本不符與重複發布沿用原本的錯誤
  await assert.rejects(api.publishBlueprint({ id: templateId, digest: '0'.repeat(64) }), /已變更/);
  assert.deepEqual(await releaseFiles(templateId), []);
  const published = await api.publishBlueprint({ id: templateId, digest: draft.digest });
  assert.equal(published.version, draft.manifest.version);
  assert.deepEqual(await releaseFiles(templateId), [draft.manifest.version + '.json']);
  await assert.rejects(api.publishBlueprint({ id: templateId, digest: draft.digest }), /已發布/);
});

test('建案展開：指紋穩定、注入所選能力的 guidelines、模組依勾選加入、不再產生 lock', async context => {
  const { templateId } = await fixture(context);
  const draft = await api.readBlueprintDraft(templateId);
  await api.publishBlueprint({ id: templateId, digest: draft.digest });
  const options = { templateId, version: draft.manifest.version, name: 'demo-portal', selected: ['public-site'] };
  const first = await api.planProject(options);
  assert.deepEqual((await api.planProject(options)).rendered, first.rendered);
  const paths = first.rendered.files.map(file => file.path);
  assert.ok(!paths.includes('architecture.lock.json'));
  assert.ok(paths.includes('apps/web/src/pages/about.astro'));
  assert.deepEqual(first.rendered.modules, [{ id: 'public-site', version: '1.0.0' }]);
  assert.deepEqual(api.projectPlanView(first).modules, first.rendered.modules);
  const without = await api.planProject({ ...options, selected: [] });
  assert.ok(!without.rendered.files.some(file => file.path.endsWith('about.astro')));
  assert.deepEqual(without.rendered.modules, []);

  const text = (path: string) => first.rendered.files.find(file => file.path === path)!.text;
  const conventions = JSON.parse(text('.studio/conventions.json')) as { guidelines: Array<{ id: string }> };
  const selected = first.selection.capabilities;
  assert.deepEqual(conventions.guidelines.map(item => item.id), draft.published.items.filter(item => selected.includes(item.id)).map(item => item.id));
  assert.ok(conventions.guidelines.length > 0 && conventions.guidelines.every(item => selected.includes(item.id)));
  assert.match(text('README.md'), /demo-portal/);
  assert.ok(!first.rendered.files.some(file => file.text.includes('{{projectName}}')));
  // 功能範本自己的 {{name.*}} 語法不可被建案展開動到
  assert.match(text('.studio/recipes/api-module/controller.ts.tpl'), /\{\{name\.kebab\}\}/);

  // 舊格式的發布版本不能展開
  const legacy = { ...draft, manifest: { ...draft.manifest, files: draft.manifest.files.filter(path => path !== '.studio/conventions.json') } };
  assert.throws(() => api.renderBlueprint({ release: legacy, name: 'demo-portal', capabilities: [], templateId, catalogVersion: '1', templateVersion: 1 }), /舊格式/);
});

test('目錄內每個能力的 guidelines 都能通過 studio 的 schema 並成功建案', async context => {
  const { templateId } = await fixture(context);
  const draft = await api.readBlueprintDraft(templateId);
  const everything = draft.published.items.map(item => item.id);
  // 資料庫種類只在藍圖附了該資料庫的模組時提供；測試用的藍圖沒有資料庫模組
  assert.equal(everything.length, api.catalog.filter(item => item.group !== 'database' || draft.manifest.modules[item.id]).length, '預設的發布內容含完整目錄');
  const rendered = api.renderBlueprint({ release: draft, name: 'demo-all', capabilities: everything, templateId, catalogVersion: draft.published.catalogVersion, templateVersion: 1 });
  const conventions = JSON.parse(rendered.files.find(file => file.path === '.studio/conventions.json')!.text) as { guidelines: Array<{ id: string; dataModel?: Array<{ name: string; columns: Array<{ name: string }> }> }> };
  assert.deepEqual(conventions.guidelines.map(item => item.id), everything);
  // 標準資料表依最終組合展開：全部勾選含多組織，租戶資料表已帶 tenant_id；沒有資料表的能力不寫 dataModel
  const roles = conventions.guidelines.find(item => item.id === 'permissions')!.dataModel!.find(table => table.name === 'roles')!;
  assert.ok(roles.columns.some(column => column.name === 'tenant_id'));
  assert.equal(conventions.guidelines.find(item => item.id === 'naming-zh')!.dataModel, undefined);
  const sessionId = randomUUID();
  // 經過與正式流程相同的 rpc；studio 的 lock／sync／check 會驗證 conventions schema
  await api.rpc({ method: 'runner/createProject', params: { sessionId, files: rendered.files } });
  const agents = await readFile(join(temp, sessionId, 'project', 'AGENTS.md'), 'utf8');
  for (const item of draft.published.items) assert.ok(agents.includes(item.name), item.name);
});

test('版本比較：新版內容變更、工作區已改、模組移除、規範變動都能列出，且不改動工作區', async context => {
  const { templateId, root, template } = await fixture(context);
  const draft = await api.readBlueprintDraft(templateId);
  await api.publishBlueprint({ id: templateId, digest: draft.digest });
  /** 下一個藍圖版本，由範例目前版本推得，範例升版時不必改測試。 */
  const upgrade = draft.manifest.version.replace(/\d+$/, patch => String(Number(patch) + 1));
  const options = { templateId, version: draft.manifest.version, name: 'demo-portal', selected: ['public-site'] };
  const first = await api.planProject(options);
  const id = randomUUID();
  await api.rpc({ method: 'runner/createProject', params: { sessionId: id, files: first.rendered.files } });

  // 新版：README 變更、移除 public-site、conventions 調整（版本須同步）
  await writeFile(join(root, 'architecture.blueprint.json'), JSON.stringify({ ...draft.manifest, version: upgrade }));
  await editConventions({ root, change: value => { value.version = upgrade; value.description = '新版說明'; } });
  await writeFile(join(root, 'README.md'), '# 新版 {{projectName}}\n');
  template.set({ capabilities: { 'public-site': 'off' }, version: 2 });
  const next = await api.readBlueprintDraft(templateId);
  await api.publishBlueprint({ id: templateId, digest: next.digest });
  assert.deepEqual((await api.planProject(options)).rendered, first.rendered, '舊版的展開結果不受新版發布影響');
  await assert.rejects(api.planProject({ ...options, version: upgrade }), /未提供/);

  const session = api.Session.build({ id, templateId, selection: {
    ...first.selection,
    blueprint: { name: options.name, version: options.version, digest: draft.digest },
  } });
  const project = join(temp, id, 'project');
  const same = await api.compareProjectBlueprint({ session, version: options.version });
  assert.deepEqual(same.changes, []);
  assert.equal(same.rulesChanged, false);

  await writeFile(join(project, 'README.md'), '# 業務文件\n');
  const comparison = await api.compareProjectBlueprint({ session, version: upgrade });
  const change = (path: string) => comparison.changes.find(entry => entry.path === path);
  assert.deepEqual(change('README.md'), { path: 'README.md', kind: 'changed', locallyChanged: true });
  assert.deepEqual(change('.studio/conventions.json'), { path: '.studio/conventions.json', kind: 'changed', locallyChanged: false });
  assert.deepEqual(change('apps/web/src/pages/about.astro'), { path: 'apps/web/src/pages/about.astro', kind: 'removed', locallyChanged: false });
  assert.deepEqual(comparison.removedCapabilities, ['public-site']);
  assert.deepEqual(comparison.modules, []);
  assert.equal(comparison.rulesChanged, true);
  assert.equal(await readFile(join(project, 'README.md'), 'utf8'), '# 業務文件\n');
  assert.ok(await readFile(join(project, 'apps/web/src/pages/about.astro'), 'utf8'), '工作區的模組檔案仍在');
});

test('規範是否變動：忽略 conventions 的 version，其他內容不同或任何 recipes 檔案新增、修改、移除都算', () => {
  const conventions = (extra: Record<string, unknown>, version = '1.0.0') => JSON.stringify({ version, name: 'demo', ...extra }, null, 2);
  const base = new Map([['.studio/conventions.json', conventions({})], ['.studio/recipes/x/recipe.json', 'R'], ['README.md', 'one']]);
  const withFile = (path: string, text: string) => new Map([...base, [path, text]]);
  assert.equal(api.rulesChanged({ base, target: new Map(base) }), false);
  assert.equal(api.rulesChanged({ base, target: withFile('README.md', 'two') }), false, '一般檔案不算');
  assert.equal(api.rulesChanged({ base, target: withFile('.studio/conventions.json', conventions({}, '1.0.1')) }), false, '只有 version 不同不算');
  assert.equal(api.rulesChanged({ base: new Map([['.studio/conventions.json', '{"version":"1.0.0"}']]), target: new Map([['.studio/conventions.json', '{"version":"1.0.1"}']]) }), false);
  assert.equal(api.rulesChanged({ base, target: withFile('.studio/conventions.json', conventions({ description: '新' }, '1.0.1')) }), true, 'version 之外的內容不同');
  assert.equal(api.rulesChanged({ base, target: withFile('.studio/conventions.json', '{ 不是 JSON') }), true, '無法解析視為已變動');
  assert.equal(api.rulesChanged({ base, target: new Map([...base].filter(([path]) => path !== '.studio/conventions.json')) }), true, 'conventions 被移除');
  assert.equal(api.rulesChanged({ base, target: withFile('.studio/recipes/x/recipe.json', 'R2') }), true);
  assert.equal(api.rulesChanged({ base, target: withFile('.studio/recipes/y/recipe.json', 'N') }), true);
  assert.equal(api.rulesChanged({ base, target: new Map([...base].filter(([path]) => !path.startsWith('.studio/recipes/'))) }), true);
  assert.equal(api.conventionsWithoutVersion('{"b":1,"version":"1.0.0","a":2}'), '{"b":1,"a":2}');
  assert.equal(api.conventionsWithoutVersion('[]'), null);
});

test('版本比較：只升版本號時 rulesChanged 為 false，規範或範本有變才為 true', async context => {
  const { templateId, root } = await fixture(context);
  const draft = await api.readBlueprintDraft(templateId);
  await api.publishBlueprint({ id: templateId, digest: draft.digest });
  const bump = (version: string) => version.replace(/\d+$/, patch => String(Number(patch) + 1));
  const patch1 = bump(draft.manifest.version);
  const patch2 = bump(patch1);
  const options = { templateId, version: draft.manifest.version, name: 'demo-portal', selected: ['public-site'] };
  const first = await api.planProject(options);
  const id = randomUUID();
  await api.rpc({ method: 'runner/createProject', params: { sessionId: id, files: first.rendered.files } });

  // 新版 1：只有藍圖版本與 conventions 的 version 改變
  await writeFile(join(root, 'architecture.blueprint.json'), JSON.stringify({ ...draft.manifest, version: patch1 }));
  await editConventions({ root, change: value => { value.version = patch1; } });
  const versionOnly = await api.readBlueprintDraft(templateId);
  await api.publishBlueprint({ id: templateId, digest: versionOnly.digest });
  // 新版 2：另外改了範本檔案
  await writeFile(join(root, 'architecture.blueprint.json'), JSON.stringify({ ...draft.manifest, version: patch2 }));
  await editConventions({ root, change: value => { value.version = patch2; } });
  await writeFile(join(root, '.studio/recipes/ui-component/Component.tsx.tpl'), (await readFile(join(root, '.studio/recipes/ui-component/Component.tsx.tpl'), 'utf8')) + '\n');
  const recipeChanged = await api.readBlueprintDraft(templateId);
  await api.publishBlueprint({ id: templateId, digest: recipeChanged.digest });

  const session = api.Session.build({ id, templateId, selection: { ...first.selection, blueprint: { name: options.name, version: options.version, digest: draft.digest } } });
  const onlyVersion = await api.compareProjectBlueprint({ session, version: patch1 });
  assert.deepEqual(onlyVersion.changes.map(change => change.path), ['.studio/conventions.json'], 'version 欄位本身仍是一項檔案差異');
  assert.equal(onlyVersion.rulesChanged, false);
  assert.equal((await api.compareProjectBlueprint({ session, version: patch2 })).rulesChanged, true);
});

test('舊格式的已發布版本不會讓列表失敗，也不被列出', async context => {
  const { templateId } = await fixture(context);
  const directory = join(api.config.DATA_DIR, 'blueprints', templateId);
  await mkdir(directory, { recursive: true });
  const old = {
    manifest: { version: '1.1.0', files: ['AGENTS.md'], modules: {}, generators: [], rules: { directories: [] }, exceptions: [] },
    files: [{ path: 'AGENTS.md', text: '# 舊' }], published: { items: [], catalogVersion: '1.0.0', templateVersion: 1 }, digest: 'a'.repeat(64), publishedAt: '2026-01-01T00:00:00.000Z',
  };
  await writeFile(join(directory, '1.1.0.json'), JSON.stringify(old));
  assert.deepEqual(await api.listBlueprints(templateId), []);
  const draft = await api.readBlueprintDraft(templateId);
  await api.publishBlueprint({ id: templateId, digest: draft.digest });
  const listed = await api.listBlueprints(templateId);
  assert.deepEqual(listed.map(item => item.version), [draft.manifest.version]);
  assert.ok(!('recipes' in listed[0]), '已發布版本的描述不含範本，不需重新試建');
});

test('聊天指示：要求執行 studio check 與 new --list，不再逐條列出規則', () => {
  const text = api.managedProjectInstructions({
    catalogVersion: '1', templateVersion: 1, capabilities: ['naming-zh'],
    blueprint: { name: 'demo-portal', version: '2.0.0', digest: 'a'.repeat(64) },
  });
  assert.match(text, /架構藍圖 2\.0\.0 建立「demo-portal」/);
  assert.match(text, /node \.studio\/studio\.mjs check/);
  assert.match(text, /new --list/);
  assert.match(text, /project\/AGENTS\.md/);
  assert.ok(!text.includes('■') && !text.includes('architecture.lock.json'));
});

test('主機檔案服務拒絕匯入秘密與連結', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'blueprint-host-')));
  try {
    const host = new LocalFiles(join(directory, 'state'));
    await writeFile(join(directory, '.env'), 'PRIVATE');
    await writeFile(join(directory, 'outside.txt'), 'KEEP');
    await symlink(join(directory, 'outside.txt'), join(directory, 'alias.txt'));
    await assert.rejects(host.blueprintRead({ root: directory, paths: ['.env'], excludes: [] }));
    await assert.rejects(host.blueprintRead({ root: directory, paths: ['alias.txt'], excludes: [] }));
    const [entry] = await host.blueprintRead({ root: await realpath(sample), paths: ['.studio/conventions.json'], excludes: [] });
    assert.ok(JSON.parse(entry.text).version);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

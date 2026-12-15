/** @file 驗證 runner 以受限環境執行映像內的 studio.mjs：建案、試建、檔案清單 schema，以及專案內假的 typescript、惡意 .git/config、被改寫的 studio.mjs 都不會被執行；測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, test } from 'node:test';
import { createInputSchema, createProject, summarize, verifyBlueprint } from '../apps/runner/src/project-builder';
import { checkProject, runNew } from '../apps/runner/src/project-studio';
import { parseJson, runSafe, runStudio, SafeError, studioBinary, studioEnv } from '../apps/runner/src/studio-runner';
import { buildTestStudio, readTree, tempWorkspace, type TreeFile } from './blueprint-test-utils';

/** 沙盒執行的替身：這裡的試建不要求檢查指令，不應被呼叫。 */
const passingExec = async () => ({ exitCode: 0, stdout: '', stderr: '' });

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

/** 讀取範本並啟用 sync（產生 AGENTS.md 區塊與 pre-commit）。 @param input patch 為檔案內容覆寫（路徑對內容），conventions 為要併入規範的欄位。 @returns 檔案清單。 */
async function template({ patch = {}, conventions = {} }: { patch?: Record<string, string>; conventions?: Record<string, unknown> } = {}): Promise<TreeFile[]> {
  const files = await readTree({ dir: source, exclude: generated });
  return files.map(file => {
    if (file.path in patch) return { ...file, text: patch[file.path] };
    if (file.path === '.studio/conventions.json') return { ...file, text: JSON.stringify({ ...JSON.parse(file.text), sync: {}, ...conventions }, null, 2) };
    return file;
  });
}

/** 以全新 session 建案。 @param input 檔案清單。 @returns session 資料夾與專案路徑。 */
async function create({ files }: { files: TreeFile[] }) {
  const sessionId = randomUUID();
  await createProject({ workspace: workspace.dir, value: { sessionId, files } });
  return { session: join(workspace.dir, sessionId), project: join(workspace.dir, sessionId, 'project') };
}

/** 執行 git 並回傳輸出。 @param input 目錄與參數。 @returns 去除尾端換行的輸出。 */
function git({ cwd, args }: { cwd: string; args: string[] }) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }).trim();
}

test('createProject 成功：寫入範本、複製 studio、初始化 git 並同步', async () => {
  const { session, project } = await create({ files: await template() });
  for (const path of ['.studio/studio.mjs', '.studio/lock.json', '.studio/hooks/pre-commit', '.git']) assert.ok(existsSync(join(project, path)), path);
  assert.match(await readFile(join(project, 'AGENTS.md'), 'utf8'), /studio/i);
  assert.equal(git({ cwd: project, args: ['config', 'core.hooksPath'] }), '.studio/hooks');
  assert.deepEqual((await readdir(session)).filter(name => name.startsWith('.blueprint-')), []);
});

test('同一 session 再次建案會被拒絕', async () => {
  const sessionId = randomUUID();
  const files = await template();
  await createProject({ workspace: workspace.dir, value: { sessionId, files } });
  await assert.rejects(createProject({ workspace: workspace.dir, value: { sessionId, files } }), /專案工作區已存在/);
});

test('範本有問題時丟 SafeError，不留下 project 與暫存資料夾，訊息不含暫存路徑', async () => {
  const sessionId = randomUUID();
  const files = await template({ patch: { '.studio/conventions.json': '{ 不是 JSON' } });
  await assert.rejects(createProject({ workspace: workspace.dir, value: { sessionId, files } }), (error: unknown) => {
    assert.ok(error instanceof SafeError);
    assert.match(error.message, /藍圖建置失敗/);
    assert.ok(!error.message.includes(workspace.dir), error.message);
    assert.ok(!error.message.includes(sessionId), error.message);
    return true;
  });
  assert.deepEqual(await readdir(join(workspace.dir, sessionId)), []);
});

test('檔案清單含保留路徑時 schema 拒絕', () => {
  const ok = { path: 'a.txt', text: 'x' };
  assert.ok(createInputSchema.safeParse({ sessionId: randomUUID(), files: [ok] }).success);
  for (const path of ['.studio/lock.json', '.studio/hooks/pre-commit', '.studio/studio.mjs', '.git/config', '.GIT/x', '.Studio/Hooks/x']) {
    assert.equal(createInputSchema.safeParse({ sessionId: randomUUID(), files: [ok, { path, text: 'x' }] }).success, false, path);
  }
});

test('verifyBlueprint：成功回傳範本；範本缺檔則失敗；都不留下暫存資料夾', async () => {
  /** 目前 os.tmpdir() 內的試建暫存資料夾。 */
  const leftovers = async () => (await readdir(tmpdir())).filter(name => name.startsWith('blueprint-verify-'));
  const before = await leftovers();
  const good = await verifyBlueprint({ value: { files: await template() }, exec: passingExec });
  const ids = good.recipes.map(recipe => recipe.id);
  assert.ok(ids.includes('api-module') && ids.includes('ui-component'), ids.join());
  const broken = (await template()).filter(file => file.path !== '.studio/recipes/api-module/controller.ts.tpl');
  await assert.rejects(verifyBlueprint({ value: { files: broken }, exec: passingExec }), (error: unknown) => {
    assert.ok(error instanceof SafeError);
    assert.ok(!error.message.includes(tmpdir()), error.message);
    return true;
  });
  assert.deepEqual(await leftovers(), before);
});

test('安全：子程序環境不含祕密與 NODE_PATH，並覆寫 git 設定', () => {
  const saved = { ...process.env };
  Object.assign(process.env, { RUNNER_SECRET: 's', CODEX_HOME: '/c', DB_PASSWORD: 'p', NODE_PATH: '/n' });
  try {
    const env = studioEnv({ home: 'x' });
    for (const key of ['RUNNER_SECRET', 'CODEX_HOME', 'DB_PASSWORD', 'NODE_PATH']) assert.ok(!(key in env), key);
    assert.equal(env.GIT_CONFIG_KEY_0, 'core.fsmonitor');
    assert.equal(env.HOME, 'x');
    // 明確設為空字串視為未設定，改用工作目錄，避免把空字串傳給 studio
    process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR = '';
    assert.equal(studioEnv({ home: 'x' }).STUDIO_TRUSTED_TYPESCRIPT_DIR, process.cwd());
  } finally {
    for (const key of ['RUNNER_SECRET', 'CODEX_HOME', 'DB_PASSWORD', 'NODE_PATH']) delete process.env[key];
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test('安全：專案內假的 typescript 不會被載入，真正的 TypeScript 仍能運作', async () => {
  // studio 只有在 tsx-duplicate-ui 轉接器啟用且有 .tsx 檔時才會載入 typescript，因此範本要啟用它，測試才真的會走到載入流程
  const block = '<article><header><h3>標題</h3><span>說明</span></header><p>內容</p></article>';
  const files = await template({ conventions: { adapters: { 'tsx-duplicate-ui': { include: ['apps/web/src/**/*.tsx'], minRepeats: 3 } } } });
  const { project } = await create({ files });
  // 違規檔案在建案後才加入，否則建案時的 check 會先失敗
  await mkdir(join(project, 'apps/web/src/components'), { recursive: true });
  await writeFile(join(project, 'apps/web/src/components/Summary.tsx'), `/** @file 重複區塊範例。 */\nexport default function Summary() { return <div>${block}${block}${block}</div>; }\n`);
  const marker = join(project, '..', 'fake-typescript-ran');
  await mkdir(join(project, 'node_modules/typescript'), { recursive: true });
  await writeFile(join(project, 'node_modules/typescript/package.json'), '{"name":"typescript","main":"index.js"}');
  await writeFile(join(project, 'node_modules/typescript/index.js'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x'); module.exports = {};`);
  const dir = join(project, 'apps/api/src/modules/status');
  await writeFile(join(dir, 'status.controller.ts'), "/** @file 違規的 controller。 */\nimport './status.repository';\n");
  await writeFile(join(dir, 'status.repository.ts'), '/** @file 資料存取。 */\nexport {};\n');
  const result = await runStudio({ root: project, args: ['check', '--json', '--no-commands'] });
  assert.equal(existsSync(marker), false);
  const report = parseJson<{ findings: Array<{ rule: string }> }>(result.stdout);
  assert.ok(report, result.stdout + result.stderr);
  assert.ok(report.findings.some(finding => finding.rule === 'boundaries'), result.stdout);
  // 重複 UI 檢查需要真正的 TypeScript；出現這項問題代表載入的是受信任位置的版本而不是假的
  assert.ok(report.findings.some(finding => finding.rule === 'tsx-duplicate-ui'), result.stdout);
});

test('安全：專案 .git/config 的 fsmonitor 不會被執行（防回歸；目前 check 不一定觸發 fsmonitor）', async () => {
  const { project } = await create({ files: await template() });
  const marker = join(project, '..', 'fsmonitor-ran');
  const script = join(project, '..', 'fsmonitor.sh');
  await writeFile(script, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
  await chmod(script, 0o755);
  await writeFile(join(project, '.git/config'), `[core]\n\tfsmonitor = ${script}\n`, { flag: 'a' });
  // runStudio 禁止 --changed，這裡刻意繞過它直接以限縮環境執行，驗證環境設定本身擋得住 fsmonitor
  await runSafe({ command: process.execPath, args: [await studioBinary(), 'check', '--changed', '--no-commands', '--root', project], cwd: project, timeoutMs: 60_000 });
  await runSafe({ command: 'git', args: ['status', '--porcelain'], cwd: project, timeoutMs: 20_000 });
  assert.equal(existsSync(marker), false);
});

test('安全：只執行映像內的 studio.mjs，專案內被改寫的版本不會執行', async () => {
  const { project } = await create({ files: await template() });
  const marker = join(project, '..', 'project-studio-ran');
  await writeFile(join(project, '.studio/studio.mjs'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x');\n`);
  const result = await runStudio({ root: project, args: ['check', '--no-commands'] });
  assert.equal(existsSync(marker), false);
  assert.equal(result.code, 0, result.stdout + result.stderr);
});

test('安全：runStudio 拒絕 --changed 與 --staged（它們會執行專案 .git/config 的 filter 驅動），且不啟動子程序', async () => {
  const { project } = await create({ files: await template() });
  for (const flag of ['--changed', '--staged']) {
    await assert.rejects(runStudio({ root: project, args: ['check', flag, '--no-commands'] }), (error: unknown) => {
      assert.ok(error instanceof SafeError);
      assert.ok(!error.message.includes(project), error.message);
      return true;
    });
  }
});

test('逾時的子程序回傳 code -1', async () => {
  const result = await runSafe({ command: process.execPath, args: ['-e', 'setTimeout(()=>{},5000)'], cwd: tmpdir(), timeoutMs: 200 });
  assert.equal(result.code, -1);
});

/** astro-nestjs 藍圖資料夾。 */
const blueprint = 'blueprints/astro-nestjs';
/** ASP.NET Core + Astro Vue 範例藍圖的來源資料夾。 */
const aspnetBlueprint = 'blueprints/aspnet-astro-vue';

/** studio check --json 報告中本測試使用的欄位。 */
interface CheckReport {
  /** 是否沒有任何未核准的問題。 */ ok: boolean;
  /** 規範問題。 */ findings: Array<{ rule: string; path: string; line?: number; message: string }>;
}

/** 依 manifest 的 files 與 modules 讀出藍圖檔案（與發布流程相同的挑選方式），並替換 {{projectName}}。 @returns 檔案清單（不含 manifest 本身）。 */
async function blueprintFiles(source = blueprint): Promise<TreeFile[]> {
  const manifest = JSON.parse(await readFile(join(source, 'architecture.blueprint.json'), 'utf8')) as { version: string; files: string[]; modules: Record<string, { files: string[] }> };
  const paths = [...manifest.files, ...Object.values(manifest.modules).flatMap(module => module.files)];
  return Promise.all(paths.map(async path => ({ path, text: (await readFile(join(source, path), 'utf8')).replaceAll('{{projectName.pascal}}', 'SampleProject').replaceAll('{{projectName.snake}}', 'sample_project').replaceAll('{{projectName}}', 'sample-project') })));
}

/** 以藍圖建案。 @param source 藍圖來源資料夾，預設為 astro-nestjs。 @returns session 識別碼與專案路徑。 */
async function createBlueprintProject(source = blueprint) {
  const { project, session } = await create({ files: await blueprintFiles(source) });
  return { project, sessionId: basename(session) };
}

/** 對已建案的專案執行驗收。 @param sessionId session 識別碼。 @returns 驗收報告。 */
async function check(sessionId: string): Promise<CheckReport> {
  return await checkProject({ workspace: workspace.dir, sessionId }) as CheckReport;
}

/** 在專案內寫入檔案（必要時建立資料夾）。 @param input 專案路徑與相對路徑對內容。 */
async function put({ project, files }: { project: string; files: Record<string, string> }): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(project, path, '..'), { recursive: true });
    await writeFile(join(project, path), text);
  }
}

/** 可重複出現的 JSX 區塊，用來觸發重複 UI 檢查。 */
const repeatedBlock = '<article><header><h3>標題</h3><span>說明</span></header><p>內容</p></article>';

test('astro-nestjs 藍圖：試建成功並提供兩個範本，建案後驗收通過', async () => {
  const files = await blueprintFiles();
  const paths = files.map(file => file.path);
  for (const reserved of ['.studio/lock.json', '.studio/studio.mjs']) assert.ok(!paths.some(path => path === reserved || path.startsWith('.studio/hooks/')), reserved);
  for (const required of ['.gitattributes', '.studio/conventions.json', 'apps/api/src/app.module.ts']) assert.ok(paths.includes(required), required);
  const { recipes } = await verifyBlueprint({ value: { files }, exec: passingExec });
  assert.deepEqual(recipes.map(recipe => recipe.id).sort(), ['api-module', 'ui-component']);
  const { project, sessionId } = await createBlueprintProject();
  const report = await check(sessionId);
  assert.deepEqual(report.findings, []);
  assert.equal(report.ok, true);
  // 受管理區塊由 sync 產生，藍圖本身只提供手寫部分，也不再提到舊的藍圖驗收
  const agents = await readFile(join(project, 'AGENTS.md'), 'utf8');
  assert.match(agents, /studio/);
  assert.doesNotMatch(agents, /藍圖驗收/);
  assert.equal(await readFile(join(project, '.gitattributes'), 'utf8'), '.studio/hooks/* text eol=lf\n');
});

test('astro-nestjs 藍圖：違規各自被對應規則抓到，合法引用不誤報', async () => {
  const { project, sessionId } = await createBlueprintProject();
  await put({ project, files: {
    // controller 直接引用 repository（第 2 行違規），同時引用 service（合法，不可被標記）
    'apps/api/src/modules/status/leaky.controller.ts': "/** @file 違規示範：controller 直接使用 repository。 */\nimport { StatusRepository } from './status.repository';\nimport { StatusService } from './status.service';\nexport const used = [StatusRepository, StatusService];\n",
    // 前端引用後端程式碼（第 3 行違規），同時引用前端共用元件（合法）
    'apps/web/src/app/components/LeakyPanel.tsx': "/** @file 違規示範：前端引用後端。 */\nimport Card from './Card';\nimport { StatusService } from '../../../../api/src/modules/status/status.service';\nexport const used = [Card, StatusService];\n",
    'apps/api/src/modules/status/Wrong.controller.ts': '/** @file 違規示範：檔名不是 kebab-case。 */\nexport {};\n',
    'apps/api/src/modules/status/no-header.service.ts': 'export const noHeader = 1;\n',
    'apps/api/src/modules/status/no-newline.service.ts': '/** @file 違規示範：結尾沒有換行。 */\nexport const value = 1;',
    'apps/api/src/modules/status/loose.service.ts': '/** @file 違規示範：使用 any。 */\nexport function loose(value: any) {\n  return value;\n}\n',
    'apps/api/src/modules/status/spaces.service.ts': '/** @file 違規示範：行尾空白。 */\nexport const spaced = 1; \n',
    'apps/web/src/app/components/Summary.tsx': `/** @file 違規示範：重複區塊。 */\nexport default function Summary() { return <div>${repeatedBlock}${repeatedBlock}${repeatedBlock}</div>; }\n`,
    '.prettierrc': '{ "singleQuote": false }\n',
    'apps/api/tsconfig.json': '{ "compilerOptions": { "strict": false } }\n',
    // tsconfig 也要遵守結尾換行與行尾空白：web 只缺結尾換行，tests 只有行尾空白（strict 皆維持啟用）
    'apps/web/tsconfig.json': '{ "compilerOptions": { "strict": true } }',
    'tests/tsconfig.json': '{ "compilerOptions": { "strict": true } } \n',
  } });
  const report = await check(sessionId);
  assert.equal(report.ok, false);
  const found = [...new Set(report.findings.map(finding => `${finding.rule}:${finding.path}`))].sort();
  assert.deepEqual(found, [
    'fixed:.prettierrc',
    'boundaries:apps/api/src/modules/status/leaky.controller.ts',
    'boundaries:apps/web/src/app/components/LeakyPanel.tsx',
    'content:apps/api/src/modules/status/loose.service.ts',
    'content:apps/api/src/modules/status/spaces.service.ts',
    'headers:apps/api/src/modules/status/no-header.service.ts',
    'headers:apps/api/src/modules/status/no-newline.service.ts',
    'headers:apps/api/tsconfig.json',
    'headers:apps/web/tsconfig.json',
    'content:tests/tsconfig.json',
    'naming:apps/api/src/modules/status/Wrong.controller.ts',
    'tsx-duplicate-ui:apps/web/src/app/components/Summary.tsx',
  ].sort());
  // 違規只落在引用 repository／apps/api 的那一行，同檔案合法的引用不會被標記
  const line = (rule: string, path: string) => report.findings.find(finding => finding.rule === rule && finding.path === path)?.line;
  assert.equal(line('boundaries', 'apps/api/src/modules/status/leaky.controller.ts'), 2);
  assert.equal(line('boundaries', 'apps/web/src/app/components/LeakyPanel.tsx'), 3);
  assert.equal(report.findings.filter(finding => finding.rule === 'boundaries').length, 2);
  assert.equal(line('content', 'tests/tsconfig.json'), 1);
});

test('astro-nestjs 藍圖：api-module 範本建立三個檔案並註冊到 AppModule，之後驗收仍通過', async () => {
  const { project, sessionId } = await createBlueprintProject();
  const input = { workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'customer-records', params: {} };
  const preview = await runNew(input);
  assert.equal(preview.report.applied, false);
  assert.deepEqual(preview.report.create.sort(), [
    'apps/api/src/modules/customer-records/customer-records.controller.ts',
    'apps/api/src/modules/customer-records/customer-records.module.ts',
    'apps/api/src/modules/customer-records/customer-records.service.ts',
  ]);
  assert.equal(preview.report.modify.length, 2);
  const applied = await runNew({ ...input, digest: preview.digest });
  assert.equal(applied.report.applied, true);
  assert.equal(applied.report.check?.ok, true);
  for (const path of applied.report.create) assert.ok(existsSync(join(project, path)), path);
  const appModule = await readFile(join(project, 'apps/api/src/app.module.ts'), 'utf8');
  assert.match(appModule, /import \{ CustomerRecordsModule \} from '\.\/modules\/customer-records\/customer-records\.module';/);
  assert.match(appModule, /CustomerRecordsModule,/);
  assert.equal((await check(sessionId)).ok, true);
});

test('astro-nestjs 藍圖：ui-component 範本建立元件，之後驗收仍通過', async () => {
  const { project, sessionId } = await createBlueprintProject();
  const input = { workspace: workspace.dir, sessionId, recipe: 'ui-component', name: 'stat-card', params: {} };
  const preview = await runNew(input);
  assert.deepEqual(preview.report.create, ['apps/web/src/pages/_components/StatCard.tsx']);
  const applied = await runNew({ ...input, digest: preview.digest });
  assert.equal(applied.report.applied, true);
  assert.equal(applied.report.check?.ok, true);
  assert.ok(existsSync(join(project, 'apps/web/src/pages/_components/StatCard.tsx')));
  const shared = { workspace: workspace.dir, sessionId, recipe: 'ui-component', name: 'info-box', params: { dir: 'app/components' } };
  const sharedPreview = await runNew(shared);
  assert.deepEqual(sharedPreview.report.create, ['apps/web/src/app/components/InfoBox.tsx']);
  assert.equal((await runNew({ ...shared, digest: sharedPreview.digest })).report.check?.ok, true);
  assert.equal((await check(sessionId)).ok, true);
});

test('aspnet-astro-vue 藍圖：試建成功並提供兩個範本，C# 命名空間以專案代號展開，建案後驗收通過', async () => {
  const files = await blueprintFiles(aspnetBlueprint);
  assert.ok(!files.some(file => file.text.includes('{{projectName')), '專案代號佔位符都要展開');
  const program = files.find(file => file.path === 'apps/api/Api/Infrastructure/ModuleRegistration.cs');
  assert.match(program?.text ?? '', /namespace SampleProject\.Api\.Infrastructure;/);
  // 權限骨架：預設要求登入，公開端點明確標記
  const text = (path: string) => files.find(file => file.path === path)?.text ?? '';
  assert.match(text('apps/api/Api/Infrastructure/Auth/AuthRegistration.cs'), /SetFallbackPolicy\(new AuthorizationPolicyBuilder\(\)\.RequireAuthenticatedUser\(\)/);
  assert.match(text('apps/api/Api/Modules/Status/StatusController.cs'), /\[AllowAnonymous\]/);
  for (const policy of ['UserRead', 'UserCreate', 'UserUpdate']) assert.match(text('apps/api/Api/Modules/Accounts/UsersController.cs'), new RegExp(`\\[Authorize\\(Policy = Permissions\\.${policy}\\)\\]`));
  // 權限代號為「資源.操作」，與能力目錄的命名規範一致
  assert.match(text('apps/api/Api/Infrastructure/Auth/Permissions.cs'), /"user\.read"/);
  // 資料庫命名：DbContext 套用 snake_case 慣例，命名慣例與資料模型檢查列為規範固定檔
  assert.match(text('apps/api/Api/Infrastructure/Persistence/AppDbContext.cs'), /Conventions\.Add\(_ => new SnakeCaseNamingConvention\(\)\)/);
  const fixed = (JSON.parse(text('.studio/conventions.json')) as { fixed: string[] }).fixed;
  for (const path of ['apps/api/Api/Infrastructure/Persistence/SnakeCaseNamingConvention.cs', 'apps/api/Api/Infrastructure/Persistence/SnakeCaseEnumConverter.cs', 'apps/api/Api.Tests/Infrastructure/DataModelConventionTests.cs']) assert.ok(fixed.includes(path), path);
  const { recipes } = await verifyBlueprint({ value: { files }, exec: passingExec });
  assert.deepEqual(recipes.map(recipe => recipe.id).sort(), ['api-module', 'ui-component']);
  const { sessionId } = await createBlueprintProject(aspnetBlueprint);
  const report = await check(sessionId);
  assert.deepEqual(report.findings, []);
  assert.equal(report.ok, true);
});

test('aspnet-api 與 astro-vue 變體藍圖：試建成功、只含自己的分層與功能範本，建案後驗收通過', async () => {
  const cases = [
    { source: 'blueprints/aspnet-api', recipe: 'api-module', absent: 'apps/web/' },
    { source: 'blueprints/astro-vue', recipe: 'ui-component', absent: 'apps/api/' },
  ];
  for (const { source, recipe, absent } of cases) {
    const files = await blueprintFiles(source);
    assert.ok(!files.some(file => file.path.startsWith(absent)), `${source} 不應含 ${absent}`);
    const { recipes } = await verifyBlueprint({ value: { files }, exec: passingExec });
    assert.deepEqual(recipes.map(item => item.id), [recipe], source);
    const { sessionId } = await createBlueprintProject(source);
    const report = await check(sessionId);
    assert.deepEqual(report.findings, [], source);
    assert.equal(report.ok, true, source);
  }
});

test('aspnet-astro-vue 藍圖：C# 分層、金額型別、Controller 權限標記、Vue 重複 UI、檔頭與命名違規各自被抓到，合法引用不誤報', async () => {
  const { project, sessionId } = await createBlueprintProject(aspnetBlueprint);
  const row = '<div class="flex gap-2 p-4 rounded"><span>{{ a }}</span><b>x</b><i>y</i></div>';
  await put({ project, files: {
    // controller 直接使用 Repository 命名空間（第 3 行）與 EF Core（第 4 行），也沒有宣告 [Authorize] 或 [AllowAnonymous]；引用 Mvc 合法
    'apps/api/Api/Modules/Status/LeakyController.cs': '/// <summary>違規示範。</summary>\nusing Microsoft.AspNetCore.Mvc;\nusing SampleProject.Api.Modules.Status.Data;\nusing Microsoft.EntityFrameworkCore;\n\nnamespace SampleProject.Api.Modules.Status;\n',
    // service 引用 HTTP 型別（第 2 行），並以 double 存金額（第 6 行）；引用自己的 Data 命名空間合法
    'apps/api/Api/Modules/Status/PriceService.cs': '/// <summary>違規示範。</summary>\nusing Microsoft.AspNetCore.Mvc;\nusing SampleProject.Api.Modules.Status.Data;\n\nnamespace SampleProject.Api.Modules.Status;\npublic sealed class PriceService { private double totalPrice; }\n',
    // service 碰登入 Cookie（第 2 行）；登入狀態只能由 Controller 寫入
    'apps/api/Api/Modules/Status/SessionService.cs': '/// <summary>違規示範。</summary>\nusing Microsoft.AspNetCore.Authentication.Cookies;\n\nnamespace SampleProject.Api.Modules.Status;\n',
    'apps/api/Api/Modules/Status/NoDoc.cs': 'namespace SampleProject.Api.Modules.Status;\npublic sealed class NoDoc;\n',
    'apps/api/Api/Modules/Status/bad_name.cs': '/// <summary>違規示範。</summary>\nnamespace SampleProject.Api.Modules.Status;\n',
    'apps/web/src/app/components/Rows.vue': `<!-- @file 違規示範：重複區塊。 -->\n<template>\n  <div>${row}${row}${row}</div>\n</template>\n`,
    'apps/web/src/app/components/NoHeader.vue': '<template><p>x</p></template>\n',
    // 其他模組直接寫通知資料表（第 4 行），應改用 INotificationSender
    'apps/api/Api/Modules/Status/NotifyService.cs': '/// <summary>違規示範。</summary>\nnamespace SampleProject.Api.Modules.Status;\n\npublic sealed class NotifyService(INotificationRepository repository);\n',
    // 頁面自己建立 SignalR 連線（第 3 行），應改用 useRealtime
    'apps/web/src/pages/_components/LiveBoard.vue': '<!-- @file 違規示範：自建連線。 -->\n<script setup lang="ts">\nconst connection = new HubConnectionBuilder();\n</script>\n',
    // 公開網站的元件載入登入狀態（第 3 行）與 requestJson（第 4 行）
    'apps/web/src/app/public/LeakyNews.vue': "<!-- @file 違規示範：公開頁面載入登入。 -->\n<script setup lang=\"ts\">\nimport { getAccessToken } from '@/shared/session/sessionStore';\nimport { requestJson } from '@/shared/api/apiClient';\n</script>\n",
  } });
  const report = await check(sessionId);
  assert.equal(report.ok, false);
  const found = [...new Set(report.findings.map(finding => `${finding.rule}:${finding.path}:${finding.line ?? ''}`))].sort();
  assert.deepEqual(found, [
    'boundaries:apps/api/Api/Modules/Status/LeakyController.cs:3',
    'boundaries:apps/api/Api/Modules/Status/LeakyController.cs:4',
    'boundaries:apps/api/Api/Modules/Status/PriceService.cs:2',
    'boundaries:apps/api/Api/Modules/Status/SessionService.cs:2',
    'content:apps/api/Api/Modules/Status/PriceService.cs:6',
    'content:apps/api/Api/Modules/Status/NotifyService.cs:4',
    'content:apps/web/src/pages/_components/LiveBoard.vue:3',
    'content:apps/web/src/app/public/LeakyNews.vue:3',
    'content:apps/web/src/app/public/LeakyNews.vue:4',
    'headers:apps/api/Api/Modules/Status/LeakyController.cs:1',
    'headers:apps/api/Api/Modules/Status/NoDoc.cs:1',
    'headers:apps/web/src/app/components/NoHeader.vue:1',
    'naming:apps/api/Api/Modules/Status/bad_name.cs:',
    'vue-duplicate-ui:apps/web/src/app/components/Rows.vue:3',
  ].sort());
});

test('aspnet-astro-vue 藍圖：api-module 範本建立七個檔案並註冊到 DI 與 AppDbContext，ui-component 依 dir 決定位置，之後驗收仍通過', async () => {
  const { project, sessionId } = await createBlueprintProject(aspnetBlueprint);
  const input = { workspace: workspace.dir, sessionId, recipe: 'api-module', name: 'order-items', params: {} };
  const preview = await runNew(input);
  assert.deepEqual(preview.report.create.sort(), [
    'apps/api/Api.Tests/Modules/OrderItems/OrderItemsServiceTests.cs',
    'apps/api/Api/Modules/OrderItems/Data/IOrderItemsRepository.cs',
    'apps/api/Api/Modules/OrderItems/Data/OrderItemsEntity.cs',
    'apps/api/Api/Modules/OrderItems/Data/OrderItemsRepository.cs',
    'apps/api/Api/Modules/OrderItems/OrderItemsContracts.cs',
    'apps/api/Api/Modules/OrderItems/OrderItemsController.cs',
    'apps/api/Api/Modules/OrderItems/OrderItemsService.cs',
  ]);
  assert.equal(preview.report.modify.length, 2);
  const applied = await runNew({ ...input, digest: preview.digest });
  assert.equal(applied.report.applied, true);
  assert.equal(applied.report.check?.ok, true);
  const registration = await readFile(join(project, 'apps/api/Api/Infrastructure/ModuleRegistration.cs'), 'utf8');
  assert.match(registration, /services\.AddScoped<Modules\.OrderItems\.Data\.IOrderItemsRepository, Modules\.OrderItems\.Data\.OrderItemsRepository>\(\);/);
  const context = await readFile(join(project, 'apps/api/Api/Infrastructure/Persistence/AppDbContext.cs'), 'utf8');
  assert.match(context, /public DbSet<Modules\.OrderItems\.Data\.OrderItemsEntity> OrderItems => Set<Modules\.OrderItems\.Data\.OrderItemsEntity>\(\);/);
  assert.match(await readFile(join(project, 'apps/api/Api/Modules/OrderItems/OrderItemsController.cs'), 'utf8'), /namespace SampleProject\.Api\.Modules\.OrderItems;[\s\S]*\[Route\("api\/order-items"\)\]\n\[Authorize\]/);
  const shared = { workspace: workspace.dir, sessionId, recipe: 'ui-component', name: 'product-card', params: { dir: 'app/components' } };
  const component = await runNew(shared);
  assert.deepEqual(component.report.create, ['apps/web/src/app/components/ProductCard.vue']);
  assert.equal((await runNew({ ...shared, digest: component.digest })).report.check?.ok, true);
  assert.equal((await check(sessionId)).ok, true);
});

test('安全：git 不會往上找到工作區之外的儲存庫（GIT_CEILING_DIRECTORIES 設為工作目錄的上一層）', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'ceiling-')));
  try {
    const project = join(parent, 'outer', 'project');
    await mkdir(project, { recursive: true });
    const init = await runSafe({ command: 'git', args: ['init', '-q'], cwd: parent, timeoutMs: 30_000 });
    assert.equal(init.code, 0, init.stderr);
    // 沒有任何限制時，專案資料夾沒有自己的 .git，git 會往上找到 parent 的儲存庫
    const unrestricted = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: project, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
    assert.equal(unrestricted.stdout.trim(), parent);
    // runSafe 把 ceiling 設為專案的上一層（outer），git 不可再往上找
    const restricted = await runSafe({ command: 'git', args: ['rev-parse', '--show-toplevel'], cwd: project, timeoutMs: 30_000 });
    assert.notEqual(restricted.code, 0, restricted.stdout);
    assert.equal(restricted.stdout.trim(), '');
    assert.equal(studioEnv({ home: 'x', ceiling: '/c' }).GIT_CEILING_DIRECTORIES, '/c');
    assert.ok(!('GIT_CEILING_DIRECTORIES' in studioEnv({ home: 'x' })));
  } finally { await rm(parent, { recursive: true, force: true }); }
});

test('建置失敗訊息：逾時或沒有輸出時不留空白；專案絕對路徑換成佔位文字；輸出過長會截斷', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'summarize-')));
  try {
    assert.equal(await summarize({ result: { code: -1, stdout: '', stderr: '' }, dir }), '逾時或無法執行');
    assert.equal(await summarize({ result: { code: 3, stdout: '  \n', stderr: '' }, dir }), '沒有輸出（結束碼 3）');
    assert.equal(await summarize({ result: { code: 2, stdout: '', stderr: `錯誤在 ${dir}/a.ts` }, dir }), '錯誤在 <專案>/a.ts');
    assert.ok((await summarize({ result: { code: 2, stdout: 'x'.repeat(5000), stderr: '' }, dir })).length <= 1200);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

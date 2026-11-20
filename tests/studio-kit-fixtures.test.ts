/** @file 以兩個範例專案驗證規範格式能表達現有藍圖與 ASP.NET Core 專案：乾淨範例全部通過，刻意違規會被回報。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import ts from 'typescript';
import { buildStudio } from '../packages/studio-kit/build.mjs';
import { checkProject } from '../packages/studio-kit/src/engine';
import { createReader, listFiles } from '../packages/studio-kit/src/files';
import { createLock } from '../packages/studio-kit/src/lock';

/** 測試結束時刪除的暫存資料夾。 */
const temps: string[] = [];
after(async () => { await Promise.all(temps.map(path => rm(path, { recursive: true, force: true }))); });

/** 建立暫存資料夾。 @param prefix 名稱前綴。 @returns 路徑。 */
async function temp(prefix: string) {
  const path = await mkdtemp(join(tmpdir(), prefix));
  temps.push(path);
  return path;
}

/** 以檔案系統上的專案執行引擎；lock 依目前規範與固定檔產生，模擬負責人已確認規範。暫存資料夾無法解析 typescript，因此直接注入 repo 的版本。 @param root 專案根目錄。 @returns 引擎結果。 */
function audit(root: string) {
  const conventionsText = readFileSync(join(root, '.studio/conventions.json'), 'utf8');
  const { fixed = [] } = JSON.parse(conventionsText) as { fixed?: string[] };
  const fixedTexts = Object.fromEntries(fixed.map(path => [path, readFileSync(join(root, path), 'utf8')]));
  const lockText = JSON.stringify(createLock({ conventionsText, fixedTexts, tool: 'test', now: new Date(0) }));
  const listing = listFiles({ root });
  return checkProject({ conventionsText, lockText, files: listing.files, skipped: listing.skipped, read: createReader({ root }), changed: null, loadTypeScript: () => ts });
}

test('Astro + NestJS 藍圖轉寫的規範：範例全部通過，刻意違規逐項回報', async () => {
  const root = await temp('studio-astro-');
  await cp('blueprints/astro-nestjs', root, { recursive: true });
  await mkdir(join(root, '.studio'));
  await cp('tests/fixtures/studio-kit/astro-nestjs/conventions.json', join(root, '.studio/conventions.json'));
  const clean = audit(root);
  assert.deepEqual(clean.configErrors, []);
  assert.deepEqual(clean.findings, []);
  assert.deepEqual(clean.notes, []);

  const controller = 'apps/api/src/modules/status/Wrong.controller.ts';
  await writeFile(join(root, controller), "import './status.repository';\nconst value: any = 1;\n");
  const panel = '<section><h2>{title}</h2><p>{body}</p></section>';
  const repeated = 'apps/web/src/components/Summary.tsx';
  await writeFile(join(root, repeated), `/** @file 測試用重複區塊。 */\n/** 摘要。 */\nexport default function Summary() {\n  return <div>${panel}${panel}${panel}</div>;\n}\n`);
  const next = audit(root);
  assert.deepEqual(next.findings.filter(finding => finding.path === controller).map(finding => finding.rule).sort(), ['boundaries', 'content', 'headers', 'naming']);
  const duplicates = next.findings.filter(finding => finding.rule === 'tsx-duplicate-ui');
  assert.equal(duplicates.length, 1);
  assert.deepEqual([duplicates[0].path, duplicates[0].line], [repeated, 4]);
  assert.match(duplicates[0].message, /出現 3 次/);
});

test('ASP.NET Core 範例：跨語言規則可用，例外標為已核准，違規以結束碼 1 回報', async () => {
  const { outfile } = await buildStudio({ outfile: join(await temp('studio-build-'), 'studio.mjs') });
  const root = await temp('studio-aspnet-');
  await cp('tests/fixtures/studio-kit/aspnet-api', root, { recursive: true });
  /** 在範例專案執行打包後的 CLI。 @param args 參數。 @returns 結束碼與輸出。 */
  const run = (args: string[]) => spawnSync(process.execPath, [outfile, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  assert.equal(run(['lock']).status, 0);

  const clean = run(['check', '--json']);
  const report = JSON.parse(clean.stdout);
  assert.equal(clean.status, 0, clean.stdout);
  assert.deepEqual(report.findings.map((finding: { rule: string; path: string; exception?: { approvedBy: string } }) => [finding.rule, finding.path, finding.exception?.approvedBy]), [
    ['naming', 'src/Api/Controllers/HealthCheck.cs', '工程主管'],
  ]);
  assert.deepEqual(report.commands.map((command: { status: string }) => command.status), ['passed', 'passed']);

  await writeFile(join(root, 'src/Api/Controllers/OrdersController.cs'), [
    '/// <summary>訂單 API。</summary>',
    'using MyApp.Infrastructure.Data;',
    '',
    'namespace MyApp.Api.Controllers;',
    '',
    'public class OrdersController',
    '{',
    '    public void Log() => Console.WriteLine("x");',
    '}',
    '',
  ].join('\n'));
  const broken = run(['check', '--json']);
  const next = JSON.parse(broken.stdout);
  assert.equal(broken.status, 1);
  const boundary = next.findings.find((finding: { rule: string }) => finding.rule === 'boundaries');
  assert.deepEqual([boundary.path, boundary.line, boundary.layer], ['src/Api/Controllers/OrdersController.cs', 2, 'controllers']);
  assert.match(boundary.message, /MyApp\.Infrastructure\.Data/);
  assert.ok(next.findings.some((finding: { rule: string; line?: number }) => finding.rule === 'content' && finding.line === 8));
});

test('NestJS 範例：api-module 與 ui-component 產出通過 check，插入可重複執行', async () => {
  const { outfile } = await buildStudio({ outfile: join(await temp('studio-build-'), 'studio.mjs') });
  const root = await temp('studio-nest-');
  await cp('tests/fixtures/studio-kit/nest-recipes', root, { recursive: true });
  /** 在範例專案執行打包後的 CLI。 @param args 參數。 @returns 結束碼與輸出。 */
  const run = (args: string[]) => spawnSync(process.execPath, [outfile, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  assert.equal(run(['lock']).status, 0);
  const created = run(['new', 'api-module', 'customer-orders', '--route', 'orders', '--yes', '--json']);
  const report = JSON.parse(created.stdout);
  assert.equal(created.status, 0, created.stdout);
  assert.deepEqual(report.create, [
    'apps/api/src/modules/customer-orders/customer-orders.controller.ts',
    'apps/api/src/modules/customer-orders/customer-orders.service.ts',
    'apps/api/src/modules/customer-orders/customer-orders.module.ts',
    'tests/customer-orders.service.test.ts',
  ]);
  assert.equal(report.check.ok, true);
  const appModule = readFileSync(join(root, 'apps/api/src/app.module.ts'), 'utf8');
  assert.ok(appModule.includes("import { CustomerOrdersModule } from './modules/customer-orders/customer-orders.module';\n// studio:module-imports"));
  assert.ok(appModule.includes('    StatusModule,\n    CustomerOrdersModule,\n    // studio:module-list'));
  assert.match(readFileSync(join(root, 'apps/api/src/modules/customer-orders/customer-orders.controller.ts'), 'utf8'), /@Controller\('orders'\)/);
  assert.equal(run(['new', 'ui-component', 'info-panel', '--yes']).status, 0);
  assert.equal(run(['check']).status, 0);

  for (const path of report.create) await rm(join(root, path));
  const again = JSON.parse(run(['new', 'api-module', 'customer-orders', '--route', 'orders', '--yes', '--json']).stdout);
  assert.deepEqual(again.modify, []);
  assert.equal(again.skipped.length, 2);
  assert.equal(readFileSync(join(root, 'apps/api/src/app.module.ts'), 'utf8'), appModule);
});

test('ASP.NET Core 範例：api-feature 使用專案變數與 enum 條件，產出通過 check', async () => {
  const { outfile } = await buildStudio({ outfile: join(await temp('studio-build-'), 'studio.mjs') });
  const root = await temp('studio-aspnet-new-');
  await cp('tests/fixtures/studio-kit/aspnet-api', root, { recursive: true });
  /** 在範例專案執行打包後的 CLI。 @param args 參數。 @returns 結束碼與輸出。 */
  const run = (args: string[]) => spawnSync(process.execPath, [outfile, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  assert.equal(run(['lock']).status, 0);
  const created = run(['new', 'api-feature', 'payments', '--kind', 'crud', '--yes', '--json']);
  const report = JSON.parse(created.stdout);
  assert.equal(created.status, 0, created.stdout);
  assert.deepEqual(report.create, ['src/Api/Controllers/PaymentsController.cs', 'src/Application/PaymentsService.cs', 'src/Application/PaymentsValidator.cs']);
  assert.match(readFileSync(join(root, 'src/Api/Controllers/PaymentsController.cs'), 'utf8'), /namespace MyApp\.Api\.Controllers;/);
  assert.match(readFileSync(join(root, 'src/Api/Program.cs'), 'utf8'), /builder\.Services\.AddScoped<MyApp\.Application\.PaymentsService>\(\);\n\/\/ studio:services/);
  const check = run(['check']);
  assert.equal(check.status, 0, check.stdout);
});

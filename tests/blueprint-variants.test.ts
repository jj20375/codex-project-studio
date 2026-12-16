/** @file 確認純後端（aspnet-api）與純前端（astro-vue）藍圖與完整藍圖同步：共用檔案沒有漂移、宣告列出實際檔案、規範只保留自己分層的規則。只讀取 blueprints/，不寫入。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blueprintSchema, blueprintScopeProblem } from '../apps/api/src/blueprint-validation';
import { filterConventions, listFiles, sourceBlueprint, syncVariants, variants } from '../scripts/sync-blueprint-variants.mjs';

/**
 * 讀取藍圖宣告。
 * @param name 藍圖資料夾名稱。
 * @returns 已通過格式驗證的宣告。
 */
async function manifestOf(name: string) {
  return blueprintSchema.parse(JSON.parse(await readFile(join('blueprints', name, 'architecture.blueprint.json'), 'utf8')));
}

test('變體藍圖與完整藍圖一致；不一致時請執行 npm run blueprints:sync', async () => {
  assert.deepEqual(await syncVariants({ check: true }), { differences: [], missing: [] });
});

test('每個藍圖的宣告恰好列出資料夾內的所有檔案，且分層與內建能力合理', async () => {
  for (const name of [sourceBlueprint, ...Object.keys(variants)]) {
    const manifest = await manifestOf(name);
    const declared = [...manifest.files, ...Object.values(manifest.modules).flatMap(module => module.files), 'architecture.blueprint.json'].sort();
    assert.deepEqual(declared, await listFiles(join('blueprints', name)), name);
    assert.equal(blueprintScopeProblem(manifest), undefined, name);
  }
  assert.deepEqual((await manifestOf('aspnet-api')).layers, ['backend']);
  assert.deepEqual((await manifestOf('astro-vue')).layers, ['frontend']);
});

test('規範依分層過濾：只針對另一層的規則、分層、邊界、指令與 UI 檢查都移除，必要檔與固定檔只留變體含有的', () => {
  const conventions = {
    layers: { 'api-services': { include: 'apps/api/**/*Service.cs' }, 'api-data': { include: 'apps/api/Data/**' }, web: { include: ['apps/web/src/**'] } },
    boundaries: [{ from: 'api-services', forbid: ['api-data'], message: 'x' }, { from: 'web', forbid: ['api-data'], message: 'y' }],
    required: { directories: ['apps/api/Api', 'apps/web/src'], files: ['global.json', 'package.json'] },
    naming: [{ include: 'apps/web/**/*.vue', style: 'PascalCase' }, { include: 'apps/api/**/*.cs', pattern: '.' }],
    headers: [{ include: 'apps/**/*.{cs,vue}', pattern: '\\n$' }],
    content: [],
    fixed: ['global.json'],
    commands: [{ id: 'dotnet-build' }, { id: 'web-check' }],
    adapters: { 'vue-duplicate-ui': { include: ['apps/web/src/**/*.vue'] } },
  };
  const backend = filterConventions({ conventions, variant: variants['aspnet-api'], name: 'aspnet-api', files: new Set(['global.json', 'package.json']) });
  assert.deepEqual(Object.keys(backend.layers), ['api-services', 'api-data']);
  assert.equal(backend.boundaries.length, 1);
  assert.deepEqual(backend.required, { directories: ['apps/api/Api'], files: ['global.json', 'package.json'] });
  assert.deepEqual([backend.naming.length, backend.headers.length, backend.commands.map(command => command.id), backend.adapters], [1, 1, ['dotnet-build'], {}]);
  const frontend = filterConventions({ conventions, variant: variants['astro-vue'], name: 'astro-vue', files: new Set(['package.json']) });
  assert.deepEqual([Object.keys(frontend.layers), frontend.boundaries, frontend.fixed], [['web'], [], []]);
  assert.deepEqual([frontend.required.files, frontend.commands.map(command => command.id), Object.keys(frontend.adapters)], [['package.json'], ['web-check'], ['vue-duplicate-ui']]);
});

test('受控附件與分段上傳只在完整藍圖：檔案服務、API、前端與部署設定齊全，單層變體不帶一半的檔案', async () => {
  const source = await manifestOf(sourceBlueprint);
  const files = source.modules['controlled-files']?.files ?? [];
  for (const path of ['apps/media-server/src/server.ts', 'apps/api/Api/Modules/Files/FilesModule.cs', 'apps/web/src/app/components/FileUpload.vue', 'deploy/modules/media.compose.yaml', 'deploy/modules/media.conf', 'deploy/nginx/locations/media.conf.template']) {
    assert.ok(files.includes(path), path);
  }
  assert.deepEqual(source.modules['chunked-upload']?.files.filter(path => files.includes(path)), [], '分段上傳不重複宣告受控附件的檔案');
  for (const name of Object.keys(variants)) {
    const manifest = await manifestOf(name);
    assert.equal(manifest.modules['controlled-files'], undefined, name);
    assert.equal(manifest.modules['chunked-upload'], undefined, name);
    // 單層變體的 deploy/modules/ 只會有資料庫種類的設定（db-*.conf），不會有檔案服務的服務設定
    assert.ok(!(await listFiles(join('blueprints', name))).some(path => path.startsWith('apps/media-server/') || (path.startsWith('deploy/modules/') && !/^deploy\/modules\/db-[a-z]+\.conf$/.test(path))), name);
  }
  // 純前端變體的 web 映像會複製 deploy/nginx/locations/，資料夾必須存在
  assert.ok((await manifestOf('astro-vue')).files.includes('deploy/nginx/locations/README.md'));
});
test('站內通知、即時推送與公開網站只在完整藍圖：API、前端與部署設定齊全，單層變體不帶一半的檔案', async () => {
  const source = await manifestOf(sourceBlueprint);
  const expected: Record<string, string[]> = {
    notifications: ['apps/api/Api/Modules/Notifications/NotificationsService.cs', 'apps/web/src/app/components/sessionWidgets/NotificationBell.vue', 'apps/web/src/pages/notifications/index.astro'],
    realtime: ['apps/api/Api/Modules/Realtime/AppHub.cs', 'apps/web/src/shared/realtime/useRealtime.ts', 'deploy/nginx/locations/realtime.conf.template'],
    'public-site': ['apps/api/Api/Modules/PublicSite/PublicNewsController.cs', 'apps/web/src/app/layouts/PublicLayout.astro', 'apps/web/src/pages/sitemap.xml.ts', 'deploy/modules/public-site.conf', 'deploy/modules/public-site.compose.yaml'],
  };
  for (const [id, paths] of Object.entries(expected)) for (const path of paths) assert.ok(source.modules[id]?.files.includes(path), `${id}：${path}`);
  // 推送介面放在基礎程式，沒有勾選即時推送時以不做事的實作注入，業務模組不用判斷
  assert.ok(source.files.includes('apps/api/Api/Infrastructure/Realtime/IRealtimePush.cs'));
  for (const name of Object.keys(variants)) {
    const manifest = await manifestOf(name);
    for (const id of Object.keys(expected)) assert.equal(manifest.modules[id], undefined, `${name}：${id}`);
    const paths = await listFiles(join('blueprints', name));
    assert.ok(!paths.some(path => /Modules\/(?:Notifications|Realtime|PublicSite)\/|shared\/realtime\/|app\/public\//.test(path)), name);
  }
});

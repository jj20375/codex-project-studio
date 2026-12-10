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

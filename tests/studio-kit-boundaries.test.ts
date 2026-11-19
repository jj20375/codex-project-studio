/** @file 驗證分層依賴：路徑換算（含 index 與 Python 套件）、命名空間萬用字元、跨語言違規回報與未支援檔案統計。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBoundaries, layersOf, moduleMatches, resolvePythonPath, resolveScriptPath } from '../packages/studio-kit/src/boundaries';
import { parseConventions, type Conventions } from '../packages/studio-kit/src/validation';

/** 解析測試用規範；解析失敗直接讓測試失敗。 @param value 規範欄位。 @returns 驗證後的規範。 */
function conventions(value: Record<string, unknown>): Conventions {
  const parsed = parseConventions(JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', ...value }));
  assert.deepEqual(parsed.errors, []);
  return parsed.value as Conventions;
}

test('TS/JS 相對引用依序嘗試原路徑、補副檔名、.js 換 .ts 與 index 檔', () => {
  const files = new Set(['src/a.ts', 'src/lib/index.tsx', 'src/b.ts']);
  assert.equal(resolveScriptPath({ from: 'src/x/y.ts', specifier: '../a', files }), 'src/a.ts');
  assert.equal(resolveScriptPath({ from: 'src/y.ts', specifier: './lib', files }), 'src/lib/index.tsx');
  assert.equal(resolveScriptPath({ from: 'src/y.ts', specifier: './b.js', files }), 'src/b.ts');
  assert.equal(resolveScriptPath({ from: 'src/y.ts', specifier: './missing', files }), 'src/missing');
});

test('Python 相對引用換算成模組檔或套件 __init__.py', () => {
  const files = new Set(['app/models.py', 'app/__init__.py', 'pkg/sub/__init__.py']);
  assert.equal(resolvePythonPath({ from: 'app/views.py', specifier: '.models', files }), 'app/models.py');
  assert.equal(resolvePythonPath({ from: 'app/sub/x.py', specifier: '..', files }), 'app/__init__.py');
  assert.equal(resolvePythonPath({ from: 'pkg/x.py', specifier: '.sub', files }), 'pkg/sub/__init__.py');
  assert.equal(resolvePythonPath({ from: 'app/views/orders.py', specifier: '..repositories', files }), 'app/repositories');
});

test('模組樣式以 * 為萬用字元，其餘照字面比對', () => {
  assert.ok(moduleMatches({ name: 'MyApp.Infrastructure.Data', patterns: ['MyApp.Infrastructure*'] }));
  assert.ok(!moduleMatches({ name: 'MyApp.Api', patterns: ['MyApp.Infrastructure*'] }));
  assert.ok(!moduleMatches({ name: 'MyAppXInfrastructure', patterns: ['MyApp.Infrastructure*'] }));
  assert.ok(moduleMatches({ name: '@/infrastructure/db', patterns: ['@/infrastructure/*'] }));
});

test('一個檔案可同時屬於多層', () => {
  const layers = conventions({ layers: { api: { include: 'api/**', description: '後端' }, controllers: { include: '**/*.controller.ts', description: '端點' } } }).layers;
  assert.deepEqual(layersOf({ path: 'api/orders.controller.ts', layers }), ['api', 'controllers']);
});

test('TS 與 C# 違規回報引用行與來源層，註解中的引用不算，不支援的檔案列入統計', () => {
  const rules = conventions({
    layers: {
      controllers: { include: ['src/controllers/**', 'Api/Controllers/**'], description: '端點' },
      repositories: { include: 'src/repositories/**', modules: ['@app/repositories*', 'MyApp.Infrastructure*'], description: '資料存取' },
    },
    boundaries: [{ from: 'controllers', forbid: ['repositories'], message: 'Controller 只能透過 service 取得資料' }],
  });
  const files: Record<string, string> = {
    'src/controllers/orders.ts': [
      "import { find } from '../repositories/order';",
      "import { list } from '@app/repositories/user';",
      "// import '../repositories/fake';",
      "import { service } from '../services/order';",
    ].join('\n'),
    'src/repositories/order.ts': '',
    'Api/Controllers/OrdersController.cs': 'using MyApp.Application;\nusing MyApp.Infrastructure.Data;\n',
    'src/controllers/Panel.vue': "import '../repositories/order'",
  };
  const result = checkBoundaries({ conventions: rules, files: Object.keys(files), allFiles: new Set(Object.keys(files)), text: path => files[path] });
  assert.deepEqual(result.findings.map(finding => [finding.path, finding.line, finding.layer]), [
    ['src/controllers/orders.ts', 1, 'controllers'],
    ['src/controllers/orders.ts', 2, 'controllers'],
    ['Api/Controllers/OrdersController.cs', 2, 'controllers'],
  ]);
  assert.equal(result.findings[0].message, 'Controller 只能透過 service 取得資料（引用 ../repositories/order）');
  assert.equal(result.unsupported, 1);
});

test('Python 相對引用以路徑判斷分層', () => {
  const rules = conventions({
    layers: { views: { include: 'app/views/**', description: '畫面' }, repositories: { include: 'app/repositories/**', description: '資料存取' } },
    boundaries: [{ from: 'views', forbid: ['repositories'], message: 'View 不可直接存取資料' }],
  });
  const files: Record<string, string> = { 'app/views/orders.py': 'from ..repositories import orders\n', 'app/repositories/orders.py': '' };
  const result = checkBoundaries({ conventions: rules, files: ['app/views/orders.py'], allFiles: new Set(Object.keys(files)), text: path => files[path] });
  assert.deepEqual(result.findings.map(finding => finding.line), [1]);
});

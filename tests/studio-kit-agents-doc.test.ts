/** @file 驗證 AGENTS.md／CLAUDE.md 區塊內容：各段只在有內容時出現、順序與格式固定，以及從專案檔案載入全部範本。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderAgentsBody, renderClaudeBody } from '../packages/studio-kit/src/agents-doc';
import { loadAllRecipes } from '../packages/studio-kit/src/recipes';
import { parseConventions, parseRecipe, type Conventions, type Recipe } from '../packages/studio-kit/src/validation';

const conventions = parseConventions(JSON.stringify({
  schemaVersion: 1, name: 'demo', version: '1.2.0', description: '示範\n專案',
  layers: { web: { include: ['web/**', 'ui/**'], description: '前端' }, api: { include: 'api/**', description: '後端' } },
  boundaries: [{ from: 'web', forbid: ['api'], message: '前端不可直接引用後端' }],
  naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }, { include: 'src/**', target: 'directory', pattern: '^[a-z]+$', message: '資料夾小寫' }],
  headers: [{ include: '**/*.ts', pattern: '^/\\*\\*', message: '要有檔頭' }],
  content: [{ include: '**/*.ts', forbid: 'console', message: '不要 console' }],
  required: { files: ['README.md'], directories: ['docs/'] },
  fixed: ['.editorconfig'],
  commands: [{ id: 'build', name: '建置', run: 'npm run build' }],
})).value as Conventions;

const recipe = parseRecipe(JSON.stringify({
  schemaVersion: 1, id: 'api-module', name: 'API 模組', description: '建立模組',
  params: { withTests: { type: 'boolean', default: true, description: '產生測試' }, kind: { type: 'enum', values: ['read', 'crud'], default: 'read', description: '種類' } },
  files: [{ template: 'a.tpl', target: 'a.ts' }],
})).value as Recipe;

test('完整規範依固定順序輸出各段', () => {
  assert.equal(renderAgentsBody({ conventions, recipes: [recipe] }), [
    '## 專案規範（demo 1.2.0）',
    '',
    '### 開發流程',
    '- 新增功能前先執行 `node .studio/studio.mjs new --list`；有合適範本就用 `node .studio/studio.mjs new <範本> <名稱> --yes` 產生',
    '- 修改完成後執行 `node .studio/studio.mjs check`，結束碼為 0 才算完成',
    '- 不可修改 `.studio/` 內的檔案；規範需要調整時請告知負責人',
    '',
    '### 說明',
    '示範 專案',
    '',
    '### 分層',
    '- web（`web/**`、`ui/**`）：前端',
    '  - 不可引用 api：前端不可直接引用後端',
    '- api（`api/**`）：後端',
    '',
    '### 命名',
    '- `src/**/*.ts`：須使用 kebab-case',
    '- `src/**`（資料夾）：資料夾小寫',
    '',
    '### 檔頭',
    '- `**/*.ts`：要有檔頭',
    '',
    '### 禁止寫法',
    '- `**/*.ts`：不要 console',
    '',
    '### 必要檔案與資料夾',
    '- `README.md`',
    '- `docs/`',
    '',
    '### 固定檔（不可修改）',
    '- `.editorconfig`',
    '',
    '### 可用範本',
    '- api-module：API 模組',
    '  - --with-tests / --no-with-tests（預設 true）產生測試',
    '  - --kind read|crud（預設 read）種類',
    '',
    '### 檢查指令',
    '- 建置：`npm run build`',
  ].join('\n'));
});

test('沒有範本時省略 new 的流程說明；空規範只有標題與開發流程', () => {
  const minimal = parseConventions(JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0' })).value as Conventions;
  assert.equal(renderAgentsBody({ conventions: minimal, recipes: [] }), [
    '## 專案規範（demo 1.0.0）',
    '',
    '### 開發流程',
    '- 修改完成後執行 `node .studio/studio.mjs check`，結束碼為 0 才算完成',
    '- 不可修改 `.studio/` 內的檔案；規範需要調整時請告知負責人',
  ].join('\n'));
});

test('CLAUDE.md 區塊只有一行引用 AGENTS.md；hook 說明寫在 AGENTS.md 的開發流程，hook 關閉時省略', () => {
  assert.equal(renderClaudeBody(), '@AGENTS.md', 'CLAUDE.md 只放一行指向 AGENTS.md，規範只有一個來源');
  const hookNote = '- 編輯檔案後與結束回合前，studio 會自動檢查規範；被擋下時請依回報的問題修正後再繼續';
  const withHooks = parseConventions(JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', sync: {} })).value as Conventions;
  assert.ok(renderAgentsBody({ conventions: withHooks, recipes: [] }).includes(hookNote));
  const withoutHooks = parseConventions(JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', sync: { claudeHooks: false } })).value as Conventions;
  assert.ok(!renderAgentsBody({ conventions: withoutHooks, recipes: [] }).includes(hookNote));
});

test('從專案檔案載入全部範本，依代號排序，壞掉的範本列為錯誤', () => {
  const good = { schemaVersion: 1, id: 'b-good', name: '好', description: '好範本', files: [{ template: 'x.tpl', target: 'x.ts' }] };
  const files = new Map([
    ['.studio/recipes/b-good/recipe.json', JSON.stringify(good)],
    ['.studio/recipes/b-good/x.tpl', 'x'],
    ['.studio/recipes/a-bad/recipe.json', '{'],
    ['.studio/recipes/no-recipe/readme.md', 'x'],
  ]);
  const { recipes, errors } = loadAllRecipes({ files, conventions });
  assert.deepEqual(recipes.map(item => item.recipe.id), ['b-good']);
  assert.deepEqual(errors.map(error => error.path), ['a-bad/recipe.json:(根)']);
});

test('有開發準則時輸出在「說明」之後、「分層」之前，縮排格式固定且換行收成空白', () => {
  const withGuidelines = parseConventions(JSON.stringify({
    schemaVersion: 1, name: 'demo', version: '1.0.0', description: '說明',
    layers: { web: { include: 'web/**', description: '前端' } },
    guidelines: [
      { id: 'naming-zh', name: '繁體中文\n與檔案命名', rules: ['介面文字使用\n繁體中文', '程式識別字使用英文'], verification: ['抽查新增檔案的\n命名'] },
      { id: 'empty', name: '只有名稱' },
    ],
  })).value as Conventions;
  const body = renderAgentsBody({ conventions: withGuidelines, recipes: [] });
  assert.ok(body.includes([
    '### 說明',
    '說明',
    '',
    '### 開發準則',
    '- 繁體中文 與檔案命名',
    '  - 介面文字使用 繁體中文',
    '  - 程式識別字使用英文',
    '  - 驗證：抽查新增檔案的 命名',
    '- 只有名稱',
    '',
    '### 分層',
  ].join('\n')));
  assert.equal(renderAgentsBody({ conventions: withGuidelines, recipes: [] }), body);
});

test('開發準則附標準資料表時逐表列出欄位型別、可為空與唯一鍵；不是 snake_case 的表名被 schema 拒絕', () => {
  const withTables = parseConventions(JSON.stringify({
    schemaVersion: 1, name: 'demo', version: '1.0.0',
    guidelines: [{ id: 'auth-login', name: '帳號登入', rules: ['規則'], verification: ['驗證'], dataModel: [
      { name: 'users', comment: '帳號', unique: [['email']], columns: [{ name: 'email', type: 'string', comment: '電子郵件' }, { name: 'locked_until', type: 'datetime', nullable: true, comment: '鎖定\n到期' }] },
      { name: 'users', comment: '所屬部門', extend: true, columns: [{ name: 'department_id', type: 'bigint', nullable: true, comment: '部門' }] },
    ] }],
  })).value as Conventions;
  assert.ok(renderAgentsBody({ conventions: withTables, recipes: [] }).includes([
    '- 帳號登入',
    '  - 規則',
    '  - 標準資料表 `users`（帳號）：`email` string（電子郵件）、`locked_until` datetime 可為空（鎖定 到期）；唯一鍵 `(email)`',
    '  - 標準補欄位 `users`（所屬部門）：`department_id` bigint 可為空（部門）',
    '  - 驗證：驗證',
  ].join('\n')));
  const bad = parseConventions(JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', guidelines: [{ id: 'x', name: 'x', dataModel: [{ name: 'Users', comment: '帳號', columns: [{ name: 'id', type: 'bigint', comment: '識別碼' }] }] }] }));
  assert.equal(bad.value, null);
  assert.match(JSON.stringify(bad.errors), /snake_case/);
});

test('沒有開發準則時不出現該標題', () => {
  assert.ok(!renderAgentsBody({ conventions, recipes: [recipe] }).includes('### 開發準則'));
});

test('有設定區塊註解、資料庫結構與檔案行數檢查時，AGENTS.md 列在「其他自動檢查」', () => {
  const withChecks = parseConventions(JSON.stringify({
    schemaVersion: 1, name: 'demo', version: '1.0.0',
    adapters: { 'block-comments': { include: ['web/**/*.vue'] }, ddl: { include: ['db/**/*.sql'] }, 'file-length': { include: ['**/*.ts'], maxLines: 800 } },
  })).value as Conventions;
  const body = renderAgentsBody({ conventions: withChecks, recipes: [] });
  assert.ok(body.includes('### 其他自動檢查'));
  assert.ok(body.includes('- `web/**/*.vue`：多行區塊註解內不可出現 `*/`'));
  assert.ok(body.includes('- `db/**/*.sql`：資料表與欄位都要有繁中註解（MariaDB COMMENT、PostgreSQL COMMENT ON、SQL Server MS_Description'));
  assert.ok(body.includes('- `**/*.ts`：單一程式檔原則上不超過 800 行'));
  const minimal = parseConventions(JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0' })).value as Conventions;
  assert.ok(!renderAgentsBody({ conventions: minimal, recipes: [] }).includes('其他自動檢查'));
});

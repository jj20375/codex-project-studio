# studio-kit 子專案 2：功能範本與 `studio new` 實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 讓專案自帶 `.studio/recipes/` 功能範本，AI 以 `node .studio/studio.mjs new <範本> <名稱>` 預覽並（加 `--yes`）產生功能骨架、在標記處插入註冊程式碼，寫入後自動檢查。

**Architecture:** 純函式模組 `names.ts`、`template.ts`、`insert.ts`、`recipes.ts`、`new-report.ts` 負責命名轉換、佔位符、標記插入、範本載入與變更清單；`apply.ts` 是唯一寫入專案的模組（含還原）；`cli.ts` 串接。範本檔雜湊納入 `lock.json`，未核准的範本不能使用。寫入後檢查重用 `checkProject`。

**Tech Stack:** Node.js 24、TypeScript 5.9（strict）、zod 4、node:test + tsx、esbuild（既有打包）。

**設計文件：** `docs/superpowers/specs/2026-11-20-studio-kit-new-design.md`

## Global Constraints

- 執行任何 node/npm 指令前先 `export PATH=~/.nvm/versions/node/v24.15.0/bin:$PATH`。
- 目前在 `feat/studio-kit-new` 分支（從 main 分出，已 commit 設計文件），不要切換分支。
- 每個檔案第一行 `/** @file <負責什麼、安全邊界> */`；每個 interface 欄位、state、匯出函式都有繁中 JSDoc，寫用途或原因。
- 函式參數超過一個時使用具名物件參數（`sort`、`map` 等內建回呼除外）。
- TypeScript `strict`，不用 `any`；外部輸入（`recipe.json`、`conventions.json`、`lock.json`）的格式驗證集中在 `validation.ts`。
- 所有使用者訊息為繁體中文，不輸出環境變數、秘密或專案以外的絕對路徑。
- 只替換完全符合 `\{\{(name|param|project)\.([A-Za-z][A-Za-z0-9]*)\}\}` 的佔位符，其他 `{{ … }}` 原樣保留。
- 功能名稱須為 kebab-case `^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`、1–64 字；五種寫法 kebab、camel、pascal、snake、constant。
- `new` 結束碼：0 只輸出清單或寫入後檢查通過；1 `--yes` 但有衝突未寫入，或寫入後檢查有問題；2 規範／lock／範本設定錯誤、未核准、參數錯誤、寫入失敗已還原、工具例外。
- 除 `studio lock` 寫 `.studio/lock.json` 與 `studio new --yes` 寫入變更清單中的檔案外，工具不寫任何檔案。
- 每次 commit 只 `git add` 該任務列出的檔案；commit 訊息結尾加 `Co-Authored-By: <實作模型> <noreply@anthropic.com>`。
- 修改後須通過根目錄 `npm run check`、`npm run build`、`npm test`。

## 與設計文件的差異（實作時的細化）

- `new --list --json` 輸出 `{ recipes: RecipeListEntry[], errors: ConfigError[] }`（設計文件寫 Array），讓壞掉的範本也能被 AI 看到原因。
- `NewReport.recipe` 在範本尚未載入就失敗時為 `null`。
- 參數代號保留字 `name`、`json`、`root`、`debug`、`yes`、`list`、`help`、`version`、`changed`、`commands`，避免與通用旗標衝突。
- enum 預設值須在選項內、保留字、參數數量上限在 `parseRecipe` 的關聯檢查中處理，不寫成 zod refine。
- 範本資料夾內超過 1 MiB（而非 256 KiB）的檔案會被拒絕，這是與既有檢查共用 `listFiles` 的上限。
- 範本資料夾內的符號連結或過大的檔案會被 `studio lock` 拒絕；在 `new` 中則表現為未核准（lock 不符），而不是另一種範本設定錯誤。

---

## 檔案結構

| 檔案 | 責任 |
|---|---|
| `packages/studio-kit/src/validation.ts`（改） | `conventions.variables`、`lock.recipes`、`recipeSchema`、`parseRecipe` |
| `packages/studio-kit/src/names.ts` | `nameVariants`、`camelFromKebab`、`kebabFromCamel` |
| `packages/studio-kit/src/template.ts` | `placeholdersIn`、`renderTemplate`、`parseWhen`、`evaluateWhen` |
| `packages/studio-kit/src/insert.ts` | `planInsert` |
| `packages/studio-kit/src/lock.ts`（改） | `recipesDirectory`；`createLock`／`checkLock` 納入範本 |
| `packages/studio-kit/src/engine.ts`（改） | 把 `.studio/recipes/` 檔案傳給 `checkLock` |
| `packages/studio-kit/src/recipes.ts` | `loadRecipe`、`parseRecipeArgs`、`planRecipe`、`isSafeTarget` |
| `packages/studio-kit/src/apply.ts` | `applyPlan`（寫入與還原） |
| `packages/studio-kit/src/new-report.ts` | `NewReport`、`newReportFromPlan`、`emptyNewReport`、`exitCodeOfNew`、`formatNewText`、`formatRecipeList` |
| `packages/studio-kit/src/cli.ts`（改） | `new` 子指令、`lock` 納入範本、說明文字 |
| `tests/fixtures/studio-kit/nest-recipes/**` | NestJS 範例與 `api-module`、`ui-component` 範本 |
| `tests/fixtures/studio-kit/aspnet-api/**`（改） | `variables`、`Program.cs` 標記、`api-feature` 範本 |

---

### Task 1: 規範、lock 與範本格式驗證

**Files:**
- Modify: `packages/studio-kit/src/validation.ts`
- Test: `tests/studio-kit-recipe-validation.test.ts`

**Interfaces:**
- Consumes: 既有 `slug`、`projectPath`、`regex`、`formatPath`、`isRecord`、`zhTW`、`ConfigError`、`ParseResult`、`crossCheck`（皆在 validation.ts 內）
- Produces:
  - `Conventions['variables']: Record<string, string>`（預設 `{}`）
  - `Lock['recipes']: Record<string, string>`（預設 `{}`）
  - `recipeSchema`、`type Recipe`、`type RecipeParam = Recipe['params'][string]`
  - `reservedParamNames: readonly string[]`
  - `markerPattern: RegExp`（`/^studio:[a-z][a-z0-9-]*$/`）
  - `parseRecipe(text: string): ParseResult<Recipe>`（錯誤路徑以 `recipe.json:` 開頭）

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-recipe-validation.test.ts`：

```ts
/** @file 驗證範本 recipe.json、規範 variables 與 lock recipes 的格式：合法範例補上預設值，錯誤附 JSON 路徑。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConventions, parseLock, parseRecipe } from '../packages/studio-kit/src/validation';

/** 最小合法範本，各測試在此基礎上加入錯誤。 */
const recipe = {
  schemaVersion: 1,
  id: 'api-module',
  name: 'API 模組',
  description: '建立模組並註冊',
  files: [{ template: 'controller.ts.tpl', target: 'src/{{name.kebab}}.controller.ts' }],
};
/** 以 JSON 字串解析，模擬讀取 recipe.json。 @param value 範本內容。 @returns 解析結果。 */
const parse = (value: unknown) => parseRecipe(JSON.stringify(value));

test('合法範本補上預設值，三種參數型別都可解析', () => {
  const { value, errors } = parse({
    ...recipe,
    params: {
      route: { type: 'string', default: '{{name.kebab}}', pattern: '^[a-z-]+$', description: '路由' },
      kind: { type: 'enum', values: ['read', 'crud'], default: 'read', description: '種類' },
      withTests: { type: 'boolean', default: true, description: '產生測試' },
    },
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(value?.inserts, []);
  assert.deepEqual(value?.next, []);
  assert.equal(value?.params.kind.type, 'enum');
});

test('enum 預設值不在選項、保留字參數、標記格式錯誤、when 格式錯誤都附 JSON 路徑', () => {
  const { value, errors } = parse({
    ...recipe,
    params: {
      kind: { type: 'enum', values: ['read'], default: 'crud', description: '種類' },
      json: { type: 'boolean', default: true, description: '保留字' },
    },
    files: [{ template: 'a.tpl', target: 'src/a.ts', when: 'with tests' }],
    inserts: [{ target: 'src/app.ts', marker: 'module-list', text: 'x' }],
  });
  assert.equal(value, null);
  const paths = errors.map(error => error.path);
  assert.ok(paths.includes('recipe.json:files[0].when'), paths.join());
  assert.ok(paths.includes('recipe.json:inserts[0].marker'), paths.join());
  const relations = parse({
    ...recipe,
    params: {
      kind: { type: 'enum', values: ['read'], default: 'crud', description: '種類' },
      json: { type: 'boolean', default: true, description: '保留字' },
    },
  }).errors.map(error => error.path);
  assert.deepEqual(relations, ['recipe.json:params.kind.default', 'recipe.json:params.json']);
});

test('未知 schemaVersion 提示需要較新版工具；JSON 錯誤指向根節點；缺欄位會列出', () => {
  assert.match(parse({ ...recipe, schemaVersion: 2 }).errors[0].message, /較新版 studio/);
  assert.deepEqual(parseRecipe('{').errors, [{ path: 'recipe.json:(根)', message: 'recipe.json 不是合法的 JSON' }]);
  const missing = parse({ schemaVersion: 1, id: 'x' }).errors.map(error => error.path);
  assert.ok(missing.includes('recipe.json:files') && missing.includes('recipe.json:name'), missing.join());
});

test('規範 variables：合法值通過，name 為保留字，鍵名與換行受限', () => {
  const base = { schemaVersion: 1, name: 'demo', version: '1.0.0' };
  assert.deepEqual(parseConventions(JSON.stringify({ ...base, variables: { rootNamespace: 'MyApp' } })).value?.variables, { rootNamespace: 'MyApp' });
  assert.deepEqual(parseConventions(JSON.stringify(base)).value?.variables, {});
  assert.deepEqual(parseConventions(JSON.stringify({ ...base, variables: { name: 'x' } })).errors.map(error => error.path), ['variables.name']);
  assert.ok(parseConventions(JSON.stringify({ ...base, variables: { Bad: 'x' } })).errors.length > 0);
  assert.ok(parseConventions(JSON.stringify({ ...base, variables: { ok: 'a\nb' } })).errors.length > 0);
});

test('lock 沒有 recipes 欄位時視為空物件', () => {
  const hash = 'a'.repeat(64);
  const { value } = parseLock(JSON.stringify({ schemaVersion: 1, tool: '1.0.0', lockedAt: '2026-11-20T00:00:00.000Z', conventions: hash }));
  assert.deepEqual(value?.recipes, {});
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-recipe-validation.test.ts`
Expected: FAIL，`parseRecipe` 不存在（`is not a function` 或匯入錯誤）。

- [ ] **Step 3: 實作**

在 `packages/studio-kit/src/validation.ts`：

1. 在 `const message = ...` 那行之後加入：

```ts
/** 專案變數與範本參數代號：小寫開頭的英數字，方便在佔位符與 camelCase 旗標間轉換。 */
const identifier = z.string().regex(/^[a-z][A-Za-z0-9]*$/, { error: '須為小寫開頭的英數字，例如 rootNamespace' });
/** 單行文字，不含換行與控制字元，避免插入程式碼時破壞結構。 */
const singleLine = z.string().min(1).max(200).refine(value => !/[\u0000-\u001f\u007f]/.test(value), { error: '不可含換行或控制字元' });
```

2. 在 `conventionsSchema` 的 `exceptions` 欄位之後加一行：

```ts
  variables: z.record(identifier, singleLine).default({}),
```

3. 在 `lockSchema` 的 `fixed` 欄位之後加一行：

```ts
  recipes: z.record(projectPath, sha256).default({}),
```

4. 在 `crossCheck` 函式結尾 `return errors;` 之前加入：

```ts
  if (Object.hasOwn(conventions.variables, 'name')) errors.push({ path: 'variables.name', message: 'name 為保留字，{{project.name}} 固定是規範名稱' });
```

5. 在 `lockSchema` 定義之後、`/** 驗證後的規範。 */` 之前加入：

```ts
/** 範本參數代號保留字：與 new 的通用旗標或功能名稱衝突。 */
export const reservedParamNames: readonly string[] = ['name', 'json', 'root', 'debug', 'yes', 'list', 'help', 'version', 'changed', 'commands'];
/** 插入標記格式。 */
export const markerPattern = /^studio:[a-z][a-z0-9-]*$/;
/** when 條件：是非參數、取反、或「參數=值」。 */
const whenSchema = z.string().regex(/^(?:!?[a-z][A-Za-z0-9]*|[a-z][A-Za-z0-9]*=[A-Za-z0-9/_.-]+)$/, { error: '條件須為 參數、!參數 或 參數=值' });
const paramDescription = z.string().min(1).max(240);
const enumValue = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, { error: '選項須為小寫英數字與連字號' });
const paramSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('string'), default: z.string().min(1).max(200).optional(), pattern: regex.optional(), description: paramDescription }),
  z.strictObject({ type: z.literal('enum'), values: z.array(enumValue).min(1).max(16), default: enumValue, description: paramDescription }),
  z.strictObject({ type: z.literal('boolean'), default: z.boolean(), description: paramDescription }),
]);
/** 路徑樣板：渲染後才驗證是否在專案內，這裡只限制長度。 */
const pathTemplate = z.string().min(1).max(512);

/** .studio/recipes/<id>/recipe.json 的格式；欄位語意見子專案 2 設計文件第 1 節。 */
export const recipeSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: slug,
  name: z.string().min(1).max(80),
  description: paramDescription,
  params: z.record(identifier, paramSchema).default({}),
  files: z.array(z.strictObject({ template: projectPath, target: pathTemplate, when: whenSchema.optional() })).min(1).max(32),
  inserts: z.array(z.strictObject({
    target: pathTemplate,
    marker: z.string().regex(markerPattern, { error: '標記須為 studio:小寫英數字與連字號' }),
    text: z.string().min(1).max(4000),
    when: whenSchema.optional(),
  })).max(32).default([]),
  next: z.array(z.string().min(1).max(240)).max(16).default([]),
});
```

6. 在 `export type Lock = ...` 之後加入：

```ts
/** 驗證後的範本。 */
export type Recipe = z.output<typeof recipeSchema>;
/** 單一範本參數定義。 */
export type RecipeParam = Recipe['params'][string];
```

7. 在 `parseLock` 之後加入：

```ts
/** 檢查範本中 zod 無法單欄表達的關聯：參數數量、保留字、enum 預設值。 @param recipe 已通過 schema 的範本。 @returns 設定錯誤。 */
function crossCheckRecipe(recipe: Recipe): ConfigError[] {
  const errors: ConfigError[] = [];
  const keys = Object.keys(recipe.params);
  if (keys.length > 16) errors.push({ path: 'recipe.json:params', message: '參數最多 16 個' });
  for (const key of keys) {
    const param = recipe.params[key];
    if (param.type === 'enum' && !param.values.includes(param.default)) errors.push({ path: `recipe.json:params.${key}.default`, message: '預設值須為 values 其中之一' });
    if (reservedParamNames.includes(key)) errors.push({ path: `recipe.json:params.${key}`, message: `${key} 為保留字，請改用其他參數名稱` });
  }
  return errors;
}

/** 解析並驗證 recipe.json 原文；錯誤路徑加上 recipe.json: 前綴。 @param text 檔案原文。 @returns 解析結果。 */
export function parseRecipe(text: string): ParseResult<Recipe> {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { value: null, errors: [{ path: 'recipe.json:(根)', message: 'recipe.json 不是合法的 JSON' }] };
  }
  if (isRecord(value) && typeof value.schemaVersion === 'number' && value.schemaVersion !== 1) {
    return { value: null, errors: [{ path: 'recipe.json:schemaVersion', message: `此範本需要較新版 studio（schemaVersion ${value.schemaVersion}）` }] };
  }
  const parsed = recipeSchema.safeParse(value, { error: zhTW.localeError });
  if (!parsed.success) return { value: null, errors: parsed.error.issues.map(issue => ({ path: `recipe.json:${formatPath(issue.path)}`, message: issue.message })) };
  const errors = crossCheckRecipe(parsed.data);
  return errors.length ? { value: null, errors } : { value: parsed.data, errors: [] };
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-recipe-validation.test.ts tests/studio-kit-validation.test.ts && npm run check -w @workspace/studio-kit`
Expected: 新測試 5 個 PASS、既有驗證測試全 PASS；`tsc` 無錯誤。不可為了通過而修改測試預期；路徑不符時檢查實作。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/validation.ts tests/studio-kit-recipe-validation.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入範本 recipe.json、規範變數與 lock 範本欄位的格式驗證

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: 名稱轉換與佔位符

**Files:**
- Create: `packages/studio-kit/src/names.ts`
- Create: `packages/studio-kit/src/template.ts`
- Test: `tests/studio-kit-names.test.ts`
- Test: `tests/studio-kit-template.test.ts`

**Interfaces:**
- Produces:
  - `names.ts`：`type NameCase = 'kebab' | 'camel' | 'pascal' | 'snake' | 'constant'`、`nameCases: readonly NameCase[]`、`type NameVariants = Record<NameCase, string>`、`nameVariants(name: string): NameVariants | null`、`camelFromKebab(value: string): string`、`kebabFromCamel(value: string): string`
  - `template.ts`：`interface Placeholder { scope: 'name' | 'param' | 'project'; key: string; text: string }`、`type ParamValues = Record<string, string | boolean>`、`interface TemplateValues { name: NameVariants; params: ParamValues; project: Readonly<Record<string, string>> }`、`placeholdersIn(text: string): Placeholder[]`、`renderTemplate({ text, values }: { text: string; values: TemplateValues }): string`、`type WhenCondition = { kind: 'flag'; param: string; negate: boolean } | { kind: 'equals'; param: string; value: string }`、`parseWhen(expression: string): WhenCondition`、`evaluateWhen({ when, params }: { when: string | undefined; params: ParamValues }): boolean`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-names.test.ts`：

```ts
/** @file 驗證功能名稱的五種寫法與旗標名稱轉換，以及拒絕不合格的名稱。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { camelFromKebab, kebabFromCamel, nameVariants } from '../packages/studio-kit/src/names';

test('kebab-case 名稱轉成五種寫法', () => {
  assert.deepEqual(nameVariants('customer-orders'), { kebab: 'customer-orders', camel: 'customerOrders', pascal: 'CustomerOrders', snake: 'customer_orders', constant: 'CUSTOMER_ORDERS' });
  assert.deepEqual(nameVariants('v2-api'), { kebab: 'v2-api', camel: 'v2Api', pascal: 'V2Api', snake: 'v2_api', constant: 'V2_API' });
  assert.deepEqual(nameVariants('order-2fa'), { kebab: 'order-2fa', camel: 'order2fa', pascal: 'Order2fa', snake: 'order_2fa', constant: 'ORDER_2FA' });
});

test('拒絕非 kebab-case 與超過 64 字的名稱', () => {
  for (const name of ['CustomerOrders', 'customer_orders', '-orders', 'orders-', '2orders', '', 'a--b']) assert.equal(nameVariants(name), null, name);
  assert.equal(nameVariants('a'.repeat(65)), null);
  assert.ok(nameVariants('a'.repeat(64)));
});

test('旗標與參數代號互轉', () => {
  assert.equal(camelFromKebab('with-tests'), 'withTests');
  assert.equal(camelFromKebab('route'), 'route');
  assert.equal(kebabFromCamel('withTests'), 'with-tests');
  assert.equal(kebabFromCamel('rootNamespace'), 'root-namespace');
});
```

`tests/studio-kit-template.test.ts`：

```ts
/** @file 驗證佔位符替換、其他 {{ }} 原樣保留、佔位符掃描與 when 條件。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameVariants } from '../packages/studio-kit/src/names';
import { evaluateWhen, parseWhen, placeholdersIn, renderTemplate, type TemplateValues } from '../packages/studio-kit/src/template';

/** 測試用的佔位符值。 */
const values: TemplateValues = {
  name: nameVariants('customer-orders')!,
  params: { route: 'orders', withTests: true, kind: 'crud' },
  project: { name: 'demo', rootNamespace: 'MyApp' },
};

test('替換三種佔位符，Vue／Angular 的 {{ }} 與相近寫法原樣保留', () => {
  const text = 'class {{name.pascal}} {} // {{param.route}} {{param.withTests}} {{project.rootNamespace}} {{project.name}}\n<p>{{ count }}</p> {{other.thing}} {{name}} {{ name.kebab }}';
  assert.equal(
    renderTemplate({ text, values }),
    'class CustomerOrders {} // orders true MyApp demo\n<p>{{ count }}</p> {{other.thing}} {{name}} {{ name.kebab }}',
  );
});

test('引用未知的名稱寫法、參數或變數時拋出錯誤', () => {
  assert.throws(() => renderTemplate({ text: '{{param.missing}}', values }), /未知的佔位符 \{\{param\.missing\}\}/);
  assert.throws(() => renderTemplate({ text: '{{project.missing}}', values }), /未知的佔位符/);
});

test('掃描佔位符並去除重複', () => {
  assert.deepEqual(placeholdersIn('{{name.kebab}} {{param.route}} {{name.kebab}} {{ x }}'), [
    { scope: 'name', key: 'kebab', text: '{{name.kebab}}' },
    { scope: 'param', key: 'route', text: '{{param.route}}' },
  ]);
});

test('三種 when 寫法', () => {
  assert.deepEqual(parseWhen('withTests'), { kind: 'flag', param: 'withTests', negate: false });
  assert.deepEqual(parseWhen('!withTests'), { kind: 'flag', param: 'withTests', negate: true });
  assert.deepEqual(parseWhen('kind=crud'), { kind: 'equals', param: 'kind', value: 'crud' });
  assert.equal(evaluateWhen({ when: undefined, params: {} }), true);
  assert.equal(evaluateWhen({ when: 'withTests', params: { withTests: true } }), true);
  assert.equal(evaluateWhen({ when: '!withTests', params: { withTests: true } }), false);
  assert.equal(evaluateWhen({ when: 'kind=crud', params: { kind: 'crud' } }), true);
  assert.equal(evaluateWhen({ when: 'kind=crud', params: { kind: 'read' } }), false);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-names.test.ts tests/studio-kit-template.test.ts`
Expected: FAIL，找不到 `names`、`template` 模組。

- [ ] **Step 3: 實作**

`packages/studio-kit/src/names.ts`：

```ts
/** @file 功能名稱的五種寫法與旗標名稱轉換；純函式，只處理字串。 */

/** 範本可取用的名稱寫法。 */
export type NameCase = 'kebab' | 'camel' | 'pascal' | 'snake' | 'constant';
/** 全部名稱寫法，用於驗證 {{name.<寫法>}}。 */
export const nameCases: readonly NameCase[] = ['kebab', 'camel', 'pascal', 'snake', 'constant'];
/** 一個功能名稱的全部寫法。 */
export type NameVariants = Record<NameCase, string>;

/** 功能名稱格式：與規範的 kebab-case 相同，確保檔名與路由一致。 */
const featureNamePattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** 把段落首字轉大寫。 @param part 段落。 @returns 首字大寫的段落。 */
const capitalize = (part: string) => part.charAt(0).toUpperCase() + part.slice(1);

/** 由 kebab-case 功能名稱產生五種寫法；格式不符或超過 64 字回傳 null。 @param name 使用者輸入的功能名稱。 @returns 名稱寫法或 null。 */
export function nameVariants(name: string): NameVariants | null {
  if (name.length > 64 || !featureNamePattern.test(name)) return null;
  const parts = name.split('-');
  return {
    kebab: name,
    camel: parts[0] + parts.slice(1).map(capitalize).join(''),
    pascal: parts.map(capitalize).join(''),
    snake: parts.join('_'),
    constant: parts.join('_').toUpperCase(),
  };
}

/** 把 kebab-case 旗標轉成 camelCase 參數代號（with-tests → withTests）。 @param value 旗標名稱。 @returns 參數代號。 */
export function camelFromKebab(value: string): string {
  return value.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());
}

/** 把 camelCase 參數代號轉成 kebab-case 旗標（withTests → with-tests）。 @param value 參數代號。 @returns 旗標名稱。 */
export function kebabFromCamel(value: string): string {
  return value.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
}
```

`packages/studio-kit/src/template.ts`：

```ts
/** @file 範本佔位符的掃描與替換、when 條件判斷；純函式。只替換 {{name|param|project.代號}}，其他 {{ }} 原樣保留。 */
import { nameCases, type NameCase, type NameVariants } from './names';

/** 一個佔位符。 */
export interface Placeholder {
  /** 佔位符種類。 */ scope: 'name' | 'param' | 'project';
  /** 名稱寫法、參數代號或變數名稱。 */ key: string;
  /** 原文，用於錯誤訊息。 */ text: string;
}
/** 範本參數值；是非參數為 boolean。 */
export type ParamValues = Record<string, string | boolean>;
/** 渲染時可用的全部值。 */
export interface TemplateValues {
  /** 功能名稱的五種寫法。 */ name: NameVariants;
  /** 範本參數值。 */ params: ParamValues;
  /** 專案變數，含 name（規範名稱）。 */ project: Readonly<Record<string, string>>;
}
/** when 條件的解析結果。 */
export type WhenCondition = { kind: 'flag'; param: string; negate: boolean } | { kind: 'equals'; param: string; value: string };

/** 佔位符語法；每次使用都建立新的 RegExp，避免 g 旗標的 lastIndex 狀態外洩。 */
const placeholderSource = '\\{\\{(name|param|project)\\.([A-Za-z][A-Za-z0-9]*)\\}\\}';

/** 找出文字中的佔位符（依出現順序、去除重複）。 @param text 範本文字。 @returns 佔位符清單。 */
export function placeholdersIn(text: string): Placeholder[] {
  const seen = new Set<string>();
  const result: Placeholder[] = [];
  for (const match of text.matchAll(new RegExp(placeholderSource, 'g'))) {
    if (seen.has(match[0])) continue;
    seen.add(match[0]);
    result.push({ scope: match[1] as Placeholder['scope'], key: match[2], text: match[0] });
  }
  return result;
}

/** 替換佔位符；引用未知的值時拋出錯誤（載入範本時應已先驗證）。 @param input 範本文字與值。 @returns 渲染結果。 */
export function renderTemplate({ text, values }: { text: string; values: TemplateValues }): string {
  return text.replace(new RegExp(placeholderSource, 'g'), (whole, scope: string, key: string) => {
    if (scope === 'name' && (nameCases as readonly string[]).includes(key)) return values.name[key as NameCase];
    if (scope === 'param' && Object.hasOwn(values.params, key)) return String(values.params[key]);
    if (scope === 'project' && Object.hasOwn(values.project, key)) return values.project[key];
    throw new Error(`未知的佔位符 ${whole}`);
  });
}

/** 解析 when 條件；格式已由 validation.ts 驗證。 @param expression 條件文字。 @returns 條件。 */
export function parseWhen(expression: string): WhenCondition {
  const equals = expression.indexOf('=');
  if (equals > 0) return { kind: 'equals', param: expression.slice(0, equals), value: expression.slice(equals + 1) };
  return expression.startsWith('!') ? { kind: 'flag', param: expression.slice(1), negate: true } : { kind: 'flag', param: expression, negate: false };
}

/** 判斷條件是否成立；沒有條件視為成立。 @param input 條件與參數值。 @returns 是否成立。 */
export function evaluateWhen({ when, params }: { when: string | undefined; params: ParamValues }): boolean {
  if (when === undefined) return true;
  const condition = parseWhen(when);
  const value = Object.hasOwn(params, condition.param) ? params[condition.param] : undefined;
  return condition.kind === 'equals' ? String(value) === condition.value : (value === true) !== condition.negate;
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-names.test.ts tests/studio-kit-template.test.ts && npm run check -w @workspace/studio-kit`
Expected: 7 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/names.ts packages/studio-kit/src/template.ts tests/studio-kit-names.test.ts tests/studio-kit-template.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入功能名稱轉換與範本佔位符

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: 標記插入

**Files:**
- Create: `packages/studio-kit/src/insert.ts`
- Test: `tests/studio-kit-insert.test.ts`

**Interfaces:**
- Produces: `type InsertResult = { status: 'inserted'; text: string } | { status: 'exists' } | { status: 'manual'; reason: string }`、`planInsert({ text, marker, insert }: { text: string; marker: string; insert: string }): InsertResult`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-insert.test.ts`：

```ts
/** @file 驗證標記插入：縮排、多行、冪等、標記前綴不誤中、找不到或重複標記、沿用 CRLF。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planInsert } from '../packages/studio-kit/src/insert';

/** 含兩個標記的 NestJS 根模組。 */
const appModule = [
  "import { StatusModule } from './modules/status/status.module';",
  '// studio:module-imports',
  '',
  '@Module({',
  '  imports: [',
  '    StatusModule,',
  '    // studio:module-list',
  '  ],',
  '})',
  'export class AppModule {}',
  '',
].join('\n');

test('插入在標記上方並套用標記的縮排，多次插入依序累積', () => {
  const first = planInsert({ text: appModule, marker: 'studio:module-list', insert: 'OrdersModule,' });
  assert.equal(first.status, 'inserted');
  const second = planInsert({ text: first.status === 'inserted' ? first.text : '', marker: 'studio:module-list', insert: 'UsersModule,' });
  assert.ok(second.status === 'inserted');
  assert.ok(second.text.includes('    StatusModule,\n    OrdersModule,\n    UsersModule,\n    // studio:module-list\n'));
  assert.ok(second.text.endsWith('export class AppModule {}\n'));
});

test('多行內容逐行套用縮排，空行不加縮排', () => {
  const result = planInsert({ text: '  // studio:x\n', marker: 'studio:x', insert: 'a();\n\nb();' });
  assert.deepEqual(result, { status: 'inserted', text: '  a();\n\n  b();\n  // studio:x\n' });
});

test('內容已存在時略過（比對時忽略前後空白），重複執行不會插兩次', () => {
  const once = planInsert({ text: appModule, marker: 'studio:module-list', insert: 'OrdersModule,' });
  const text = once.status === 'inserted' ? once.text : '';
  assert.deepEqual(planInsert({ text, marker: 'studio:module-list', insert: 'OrdersModule,' }), { status: 'exists' });
  assert.deepEqual(planInsert({ text: 'StatusModule,\n// studio:x\n', marker: 'studio:x', insert: '  StatusModule,' }), { status: 'exists' });
});

test('studio:module 不會誤中 studio:module-list；找不到或重複標記交給手動處理', () => {
  assert.deepEqual(planInsert({ text: appModule, marker: 'studio:module', insert: 'x' }), { status: 'manual', reason: '找不到標記 studio:module' });
  assert.deepEqual(planInsert({ text: '// studio:x\n// studio:x\n', marker: 'studio:x', insert: 'y' }), { status: 'manual', reason: '標記 studio:x 出現 2 次' });
  assert.equal(planInsert({ text: '<!-- studio:x -->\n', marker: 'studio:x', insert: '<li/>' }).status, 'inserted');
});

test('CRLF 檔案沿用 CRLF', () => {
  assert.deepEqual(planInsert({ text: 'a\r\n  // studio:x\r\n', marker: 'studio:x', insert: 'b();' }), { status: 'inserted', text: 'a\r\n  b();\r\n  // studio:x\r\n' });
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-insert.test.ts`
Expected: FAIL，找不到 `insert` 模組。

- [ ] **Step 3: 實作**

`packages/studio-kit/src/insert.ts`：

```ts
/** @file 在目標檔案的 studio:<代號> 標記上方插入程式碼；純函式。標記找不到或重複時不硬改，交給手動處理。 */

/** 單段插入的結果。 */
export type InsertResult =
  | { status: 'inserted'; text: string }
  | { status: 'exists' }
  | { status: 'manual'; reason: string };

/** 跳脫正規式特殊字元。 @param value 原文。 @returns 跳脫後文字。 */
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 計算插入結果：內容已存在則略過；標記恰好一行則插在其上方並套用其縮排；否則交給手動處理。 @param input 目標檔內容、標記與要插入的內容。 @returns 插入結果。 */
export function planInsert({ text, marker, insert }: { text: string; marker: string; insert: string }): InsertResult {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const insertLines = insert.split(/\r?\n/);
  const wanted = insertLines.map(line => line.trim());
  const existing = lines.map(line => line.trim());
  for (let start = 0; start + wanted.length <= existing.length; start++) {
    if (wanted.every((line, offset) => existing[start + offset] === line)) return { status: 'exists' };
  }
  const pattern = new RegExp(`${escapeRegex(marker)}(?![a-z0-9-])`);
  const hits = lines.flatMap((line, index) => (pattern.test(line) ? [index] : []));
  if (hits.length === 0) return { status: 'manual', reason: `找不到標記 ${marker}` };
  if (hits.length > 1) return { status: 'manual', reason: `標記 ${marker} 出現 ${hits.length} 次` };
  const index = hits[0];
  const indent = /^[ \t]*/.exec(lines[index])?.[0] ?? '';
  lines.splice(index, 0, ...insertLines.map(line => (line.length ? indent + line : line)));
  return { status: 'inserted', text: lines.join(newline) };
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-insert.test.ts && npm run check -w @workspace/studio-kit`
Expected: 5 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/insert.ts tests/studio-kit-insert.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入標記位置的程式碼插入

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: 範本納入 lock

**Files:**
- Modify: `packages/studio-kit/src/lock.ts`
- Modify: `packages/studio-kit/src/engine.ts`
- Modify: `packages/studio-kit/src/cli.ts`（只改 `runLock` 與 import）
- Test: `tests/studio-kit-lock.test.ts`（在檔尾新增）
- Test: `tests/studio-kit-engine.test.ts`（在檔尾新增）
- Test: `tests/studio-kit-cli.test.ts`（在檔尾新增）

**Interfaces:**
- Consumes: `Lock['recipes']`（Task 1）
- Produces:
  - `recipesDirectory = '.studio/recipes/'`
  - `checkLock({ conventionsText, lock, recipes }: { conventionsText: string; lock: Lock | null; recipes?: ReadonlyMap<string, string> }): Finding[]`
  - `createLock({ conventionsText, fixedTexts, recipeTexts, tool, now }: { …; recipeTexts?: Readonly<Record<string, string>>; … }): Lock`

- [ ] **Step 1: 寫失敗的測試**

在 `tests/studio-kit-lock.test.ts` 檔尾加入（該檔已 import `checkLock`、`createLock`、`parseLock`）：

```ts
test('範本檔納入 lock：新增、刪除、修改都回報，換行差異不算修改', () => {
  const recipeTexts = { '.studio/recipes/a/recipe.json': '{}\n', '.studio/recipes/a/x.tpl': 'x\n' };
  const lock = createLock({ conventionsText, fixedTexts: {}, recipeTexts, tool: '1.0.0', now: new Date(0) });
  assert.deepEqual(Object.keys(lock.recipes), ['.studio/recipes/a/recipe.json', '.studio/recipes/a/x.tpl']);
  assert.deepEqual(parseLock(JSON.stringify(lock)).errors, []);
  assert.deepEqual(checkLock({ conventionsText, lock, recipes: new Map([['.studio/recipes/a/recipe.json', '{}\r\n'], ['.studio/recipes/a/x.tpl', 'x\n']]) }), []);
  const changed = checkLock({ conventionsText, lock, recipes: new Map([['.studio/recipes/a/recipe.json', '{}\n'], ['.studio/recipes/a/y.tpl', 'y\n']]) });
  assert.deepEqual(changed.map(finding => [finding.rule, finding.path]), [['lock', '.studio/recipes/a/x.tpl'], ['lock', '.studio/recipes/a/y.tpl']]);
  assert.match(changed[0].message, /範本已修改/);
});

test('舊 lock 沒有範本紀錄、專案也沒有範本時不回報', () => {
  const lock = createLock({ conventionsText, fixedTexts: {}, tool: '1.0.0', now: new Date(0) });
  assert.deepEqual(lock.recipes, {});
  assert.deepEqual(checkLock({ conventionsText, lock }), []);
});
```

在 `tests/studio-kit-engine.test.ts` 檔尾加入（該檔已 import `checkProject`、`createLock`）：

```ts
test('引擎把 .studio/recipes 的檔案交給 lock 比對', () => {
  const conventionsText = JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0' });
  const files: Record<string, string> = { '.studio/recipes/a/recipe.json': '{}' };
  const lockText = JSON.stringify(createLock({ conventionsText, fixedTexts: {}, recipeTexts: files, tool: 'test', now: new Date(0) }));
  const read = (path: string) => (path in files ? { text: files[path] } : { skip: '無法讀取' });
  assert.deepEqual(checkProject({ conventionsText, lockText, files: Object.keys(files), read, changed: null }).findings, []);
  files['.studio/recipes/a/recipe.json'] = '{"changed":true}';
  const result = checkProject({ conventionsText, lockText, files: Object.keys(files), read, changed: null });
  assert.deepEqual(result.findings.map(finding => [finding.rule, finding.path]), [['lock', '.studio/recipes/a/recipe.json']]);
});
```

在 `tests/studio-kit-cli.test.ts` 檔尾加入（該檔已有 `project`、`cli`、`checkJson`、`join`、`readFile`、`writeFile` 可用）：

```ts
test('lock 記錄範本檔，範本被修改後 check 回報', async () => {
  const root = await project({ conventions: {}, files: { '.studio/recipes/a/recipe.json': '{}\n', '.studio/recipes/a/x.tpl': 'x\n' } });
  const locked = cli({ cwd: root, args: ['lock'] });
  assert.equal(locked.status, 0, locked.stderr);
  assert.match(locked.stdout, /範本檔 2 個/);
  const lock = JSON.parse(await readFile(join(root, '.studio/lock.json'), 'utf8'));
  assert.deepEqual(Object.keys(lock.recipes), ['.studio/recipes/a/recipe.json', '.studio/recipes/a/x.tpl']);
  assert.equal(checkJson({ cwd: root }).status, 0);
  await writeFile(join(root, '.studio/recipes/a/x.tpl'), 'changed\n');
  const { status, report } = checkJson({ cwd: root });
  assert.equal(status, 1);
  assert.deepEqual(report.findings.map((finding: { rule: string; path: string }) => [finding.rule, finding.path]), [['lock', '.studio/recipes/a/x.tpl']]);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-lock.test.ts tests/studio-kit-engine.test.ts tests/studio-kit-cli.test.ts`
Expected: 新增的 4 個測試 FAIL（`lock.recipes` 為 undefined 或沒有回報範本差異），既有測試仍 PASS。

- [ ] **Step 3: 實作 `lock.ts`**

在 `conventionsPath` 之後加入：

```ts
/** 範本資料夾；底下所有檔案都納入 lock，避免 AI 修改範本繞過規範。 */
export const recipesDirectory = '.studio/recipes/';
```

把 `checkLock` 換成：

```ts
/** 確認規範檔與範本檔都與 lock 紀錄一致；不一致代表未經負責人確認。 @param input 規範原文、lock 與範本檔（專案相對路徑 → 文字）。 @returns lock 問題。 */
export function checkLock({ conventionsText, lock, recipes = new Map() }: { conventionsText: string; lock: Lock | null; recipes?: ReadonlyMap<string, string> }): Finding[] {
  if (!lock) return [{ rule: 'lock', path: lockPath, message: '尚未建立 .studio/lock.json，請由負責人確認規範後執行 studio lock' }];
  const findings: Finding[] = [];
  if (lock.conventions !== hashText(conventionsText)) findings.push({ rule: 'lock', path: conventionsPath, message: '規範檔已修改，需經負責人確認後重新執行 studio lock' });
  const paths = [...new Set([...Object.keys(lock.recipes), ...recipes.keys()])].sort();
  for (const path of paths) {
    const source = recipes.get(path);
    const recorded = Object.hasOwn(lock.recipes, path) ? lock.recipes[path] : undefined;
    if (source === undefined || recorded !== hashText(source)) findings.push({ rule: 'lock', path, message: '範本已修改，需經負責人確認後重新執行 studio lock' });
  }
  return findings;
}
```

把 `createLock` 換成：

```ts
/** 依目前規範、固定檔與範本檔產生 lock 內容。 @param input 規範原文、固定檔文字、範本檔文字、工具版本與時間。 @returns lock 物件。 */
export function createLock({ conventionsText, fixedTexts, recipeTexts = {}, tool, now }: {
  conventionsText: string; fixedTexts: Readonly<Record<string, string>>; recipeTexts?: Readonly<Record<string, string>>; tool: string; now: Date;
}): Lock {
  /** 依路徑排序並計算雜湊，讓 lock 內容穩定。 */
  const hashAll = (texts: Readonly<Record<string, string>>) => Object.fromEntries(Object.keys(texts).sort().map(path => [path, hashText(texts[path])]));
  return { schemaVersion: 1, tool, lockedAt: now.toISOString(), conventions: hashText(conventionsText), fixed: hashAll(fixedTexts), recipes: hashAll(recipeTexts) };
}
```

- [ ] **Step 4: 實作 `engine.ts`**

import 改為 `import { checkFixed, checkLock, recipesDirectory } from './lock';`。在 `const notes: string[] = [];` 之後加入：

```ts
  /** 範本檔交給 lock 比對；讀不到的範本不放入，會被視為與 lock 不符。 */
  const recipes = new Map<string, string>();
  for (const path of files) {
    if (!path.startsWith(recipesDirectory)) continue;
    const source = text(path);
    if (source !== undefined) recipes.set(path, source);
  }
```

並把 `...checkLock({ conventionsText: input.conventionsText, lock }),` 改為 `...checkLock({ conventionsText: input.conventionsText, lock, recipes }),`。

- [ ] **Step 5: 實作 `cli.ts` 的 `runLock`**

import 改為 `import { conventionsPath, createLock, lockPath, recipesDirectory } from './lock';`。在 `runLock` 中，`if (missing.length) {` 之前加入：

```ts
  /** 範本檔一併鎖定；列檔時略過的範本（符號連結、過大）無法鎖定。 */
  const listing = listFiles({ root });
  const recipeTexts: Record<string, string> = {};
  for (const path of listing.files) if (path.startsWith(recipesDirectory)) recipeTexts[path] = readFileSync(join(root, path), 'utf8');
  for (const entry of listing.skipped) if (entry.path.startsWith(recipesDirectory)) unusable.push(`${entry.path}（${entry.reason}）`);
```

把 `unusable` 錯誤訊息改為 `固定檔或範本檔無法鎖定（check 不會核對符號連結與超過 1 MiB 的檔案），未產生 lock：`，`createLock` 呼叫加上 `recipeTexts`，成功訊息改為：

```ts
  io.stdout(`已更新 ${lockPath}：${parsed.value.name} ${parsed.value.version}，固定檔 ${Object.keys(lock.fixed).length} 個、範本檔 ${Object.keys(lock.recipes).length} 個\n`);
```

- [ ] **Step 6: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-lock.test.ts tests/studio-kit-engine.test.ts tests/studio-kit-cli.test.ts && npm run check -w @workspace/studio-kit`
Expected: 全部 PASS；`tsc` 無錯誤。若既有 CLI 測試斷言舊的 unusable 訊息文字，更新該斷言以符合新訊息並在報告說明。

- [ ] **Step 7: Commit**

```bash
git add packages/studio-kit/src/lock.ts packages/studio-kit/src/engine.ts packages/studio-kit/src/cli.ts tests/studio-kit-lock.test.ts tests/studio-kit-engine.test.ts tests/studio-kit-cli.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 將範本檔納入 lock 核對

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: 範本載入、參數解析與變更清單

**Files:**
- Create: `packages/studio-kit/src/recipes.ts`
- Test: `tests/studio-kit-recipes.test.ts`

**Interfaces:**
- Consumes: `parseRecipe`、`Recipe`、`Conventions`、`ConfigError`、`ParseResult`（Task 1／既有）；`nameCases`、`NameVariants`、`camelFromKebab`、`kebabFromCamel`（Task 2）；`placeholdersIn`、`renderTemplate`、`parseWhen`、`evaluateWhen`、`ParamValues`（Task 2）；`planInsert`（Task 3）
- Produces:
  - `interface LoadedRecipe { recipe: Recipe; templates: ReadonlyMap<string, string> }`
  - `loadRecipe({ id, files, conventions }: { id: string; files: ReadonlyMap<string, string>; conventions: Conventions }): ParseResult<LoadedRecipe>` — `files` 鍵為相對於範本資料夾的路徑（含 `recipe.json`）
  - `projectValues(conventions: Conventions): Record<string, string>` — `{ ...variables, name }`
  - `parseRecipeArgs({ recipe, args, names, project }: { recipe: Recipe; args: readonly string[]; names: NameVariants; project: Readonly<Record<string, string>> }): ParseResult<ParamValues>` — 錯誤 `path` 為旗標（例如 `--route`）
  - `isSafeTarget(path: string): boolean`
  - `interface RecipePlan { create: Array<{ path: string; text: string }>; inserts: Array<{ path: string; marker: string; text: string }>; skipped: Array<{ path: string; marker: string; reason: string }>; manual: Array<{ path: string; marker: string; text: string; reason: string }>; conflicts: string[]; edits: Array<{ path: string; before: string; after: string }>; next: string[] }`
  - `planRecipe({ loaded, names, params, project, exists, readText }: { loaded: LoadedRecipe; names: NameVariants; params: ParamValues; project: Readonly<Record<string, string>>; exists: (path: string) => boolean; readText: (path: string) => string | null }): ParseResult<RecipePlan>`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-recipes.test.ts`：

```ts
/** @file 驗證範本載入（佔位符與條件的關聯檢查）、參數解析與錯誤、變更清單的五種分類與路徑安全。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameVariants } from '../packages/studio-kit/src/names';
import { isSafeTarget, loadRecipe, parseRecipeArgs, planRecipe, projectValues, type LoadedRecipe } from '../packages/studio-kit/src/recipes';
import { parseConventions, type Conventions } from '../packages/studio-kit/src/validation';

const conventions = parseConventions(JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', variables: { rootNamespace: 'MyApp' } })).value as Conventions;
const project = projectValues(conventions);
const names = nameVariants('customer-orders')!;

/** 合法的範本與範本檔。 */
const recipe = {
  schemaVersion: 1, id: 'api-module', name: 'API 模組', description: '建立模組',
  params: {
    route: { type: 'string', default: '{{name.kebab}}', pattern: '^[a-z0-9/-]+$', description: '路由' },
    withTests: { type: 'boolean', default: false, description: '測試' },
    kind: { type: 'enum', values: ['read', 'crud'], default: 'read', description: '種類' },
  },
  files: [
    { template: 'controller.ts.tpl', target: 'src/{{name.kebab}}/{{name.kebab}}.controller.ts' },
    { template: 'test.ts.tpl', target: 'tests/{{name.kebab}}.test.ts', when: 'withTests' },
    { template: 'crud.ts.tpl', target: 'src/{{name.kebab}}/crud.ts', when: 'kind=crud' },
  ],
  inserts: [
    { target: 'src/app.ts', marker: 'studio:imports', text: "import { {{name.pascal}} } from './{{name.kebab}}/{{name.kebab}}.controller';" },
    { target: 'src/app.ts', marker: 'studio:list', text: '{{name.pascal}},' },
    { target: 'src/missing.ts', marker: 'studio:x', text: 'x' },
  ],
  next: ['命名空間 {{project.rootNamespace}}'],
};
/** 範本資料夾內容。 */
const files = new Map([
  ['recipe.json', JSON.stringify(recipe)],
  ['controller.ts.tpl', "export class {{name.pascal}} { route = '{{param.route}}'; }\n<p>{{ count }}</p>\n"],
  ['test.ts.tpl', '// {{name.kebab}}\n'],
  ['crud.ts.tpl', '// crud\n'],
]);

/** 載入成功的範本，讓後續測試不必重複斷言。 @returns 範本。 */
function loaded(): LoadedRecipe {
  const result = loadRecipe({ id: 'api-module', files, conventions });
  assert.deepEqual(result.errors, []);
  return result.value as LoadedRecipe;
}

test('載入時檢查資料夾名稱、範本檔、佔位符與 when 條件', () => {
  loaded();
  const broken = { ...recipe, id: 'other', files: [
    { template: 'nope.tpl', target: 'src/{{param.missing}}.ts' },
    { template: 'test.ts.tpl', target: 'a.ts', when: 'route' },
    { template: 'test.ts.tpl', target: 'b.ts', when: 'kind=delete' },
    { template: 'test.ts.tpl', target: 'c.ts', when: 'withTests=true' },
  ], params: { ...recipe.params, label: { type: 'string', default: '{{param.route}}', description: '不可引用參數' } } };
  const result = loadRecipe({ id: 'api-module', files: new Map([...files, ['recipe.json', JSON.stringify(broken)]]), conventions });
  assert.equal(result.value, null);
  assert.deepEqual(result.errors.map(error => error.path), [
    'recipe.json:id',
    'recipe.json:files[0].template',
    'recipe.json:files[0].target',
    'recipe.json:files[1].when',
    'recipe.json:files[2].when',
    'recipe.json:files[3].when',
    'recipe.json:params.label.default',
  ]);
  assert.deepEqual(loadRecipe({ id: 'api-module', files: new Map(), conventions }).errors, [{ path: 'recipe.json', message: '缺少 recipe.json' }]);
  const unknownVariable = loadRecipe({ id: 'api-module', files: new Map([...files, ['test.ts.tpl', '{{project.missing}}']]), conventions });
  assert.deepEqual(unknownVariable.errors.map(error => error.path), ['test.ts.tpl']);
});

test('參數解析：預設值、是非取反、字串格式、選項、必填、重複、未知與缺值', () => {
  const { recipe: parsed } = loaded();
  assert.deepEqual(parseRecipeArgs({ recipe: parsed, args: [], names, project }).value, { route: 'customer-orders', withTests: false, kind: 'read' });
  assert.deepEqual(parseRecipeArgs({ recipe: parsed, args: ['--route', 'orders/v2', '--with-tests', '--kind', 'crud'], names, project }).value, { route: 'orders/v2', withTests: true, kind: 'crud' });
  assert.equal(parseRecipeArgs({ recipe: parsed, args: ['--no-with-tests'], names, project }).value?.withTests, false);
  const errors = (args: string[]) => parseRecipeArgs({ recipe: parsed, args, names, project }).errors.map(error => error.path);
  assert.deepEqual(errors(['--route', 'Orders']), ['--route']);
  assert.deepEqual(errors(['--kind', 'delete']), ['--kind']);
  assert.deepEqual(errors(['--color', 'red']), ['--color']);
  assert.deepEqual(errors(['--route']), ['--route']);
  assert.deepEqual(errors(['--with-tests', '--no-with-tests']), ['--no-with-tests']);
  assert.deepEqual(errors(['--no-route']), ['--no-route']);
  assert.deepEqual(errors(['extra']), ['extra']);
  assert.deepEqual(errors(['--__proto__', 'x']), ['--__proto__']);
  const required = { ...parsed, params: { label: { type: 'string' as const, description: '必填' } } };
  assert.deepEqual(parseRecipeArgs({ recipe: required, args: [], names, project }).errors.map(error => error.path), ['--label']);
});

test('變更清單：新增、插入、略過、手動、衝突與 next', () => {
  const recipeValue = loaded();
  const existing = new Map([
    ['src/app.ts', "import { Status } from './status';\n// studio:imports\nexport const list = [\n  Status,\n  CustomerOrders,\n  // studio:list\n];\n"],
    ['tests/customer-orders.test.ts', 'old'],
  ]);
  const result = planRecipe({
    loaded: recipeValue, names, params: { route: 'orders', withTests: true, kind: 'read' }, project,
    exists: path => existing.has(path), readText: path => existing.get(path) ?? null,
  });
  assert.deepEqual(result.errors, []);
  const plan = result.value!;
  assert.deepEqual(plan.create, [{ path: 'src/customer-orders/customer-orders.controller.ts', text: "export class CustomerOrders { route = 'orders'; }\n<p>{{ count }}</p>\n" }]);
  assert.deepEqual(plan.conflicts, ['tests/customer-orders.test.ts']);
  assert.deepEqual(plan.inserts.map(item => item.marker), ['studio:imports']);
  assert.deepEqual(plan.skipped, [{ path: 'src/app.ts', marker: 'studio:list', reason: '內容已存在' }]);
  assert.deepEqual(plan.manual, [{ path: 'src/missing.ts', marker: 'studio:x', text: 'x', reason: '找不到目標檔案' }]);
  assert.equal(plan.edits.length, 1);
  assert.equal(plan.edits[0].before, existing.get('src/app.ts'));
  assert.ok(plan.edits[0].after.includes("import { CustomerOrders } from './customer-orders/customer-orders.controller';\n// studio:imports"));
  assert.deepEqual(plan.next, ['命名空間 MyApp']);
});

test('渲染後的路徑必須在專案內且不在 .studio/，同目標重複是範本錯誤', () => {
  assert.ok(isSafeTarget('src/a.ts'));
  for (const path of ['/etc/x', '../x', 'a/../../x', 'a//b', '.studio/x', 'C:/x', 'a\\b', './a']) assert.equal(isSafeTarget(path), false, path);
  const escaping = { ...recipe, params: { dir: { type: 'string', default: '..', description: '目錄' } }, files: [{ template: 'test.ts.tpl', target: '{{param.dir}}/x.ts' }, { template: 'test.ts.tpl', target: 'same.ts' }, { template: 'test.ts.tpl', target: 'same.ts' }], inserts: [], next: [] };
  const value = loadRecipe({ id: 'api-module', files: new Map([...files, ['recipe.json', JSON.stringify(escaping)]]), conventions }).value!;
  const result = planRecipe({ loaded: value, names, params: { dir: '..' }, project, exists: () => false, readText: () => null });
  assert.equal(result.value, null);
  assert.deepEqual(result.errors.map(error => error.path), ['recipe.json:files[0].target', 'recipe.json:files[2].target']);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-recipes.test.ts`
Expected: FAIL，找不到 `recipes` 模組。

- [ ] **Step 3: 實作**

`packages/studio-kit/src/recipes.ts`：

```ts
/** @file 範本載入（含佔位符與條件的關聯檢查）、參數解析與變更清單；純函式，讀檔與檔案是否存在由呼叫端注入，不寫入任何檔案。 */
import { planInsert } from './insert';
import { camelFromKebab, kebabFromCamel, nameCases, type NameVariants } from './names';
import { evaluateWhen, parseWhen, placeholdersIn, renderTemplate, type ParamValues, type Placeholder } from './template';
import { parseRecipe, type ConfigError, type Conventions, type ParseResult, type Recipe } from './validation';

/** 載入並驗證完成的範本。 */
export interface LoadedRecipe {
  /** 驗證後的 recipe.json。 */ recipe: Recipe;
  /** 範本資料夾內的檔案（相對路徑 → 文字）。 */ templates: ReadonlyMap<string, string>;
}

/** 產生功能前計算出的變更清單；寫入與輸出都依此進行。 */
export interface RecipePlan {
  /** 要新增的檔案與內容。 */ create: Array<{ path: string; text: string }>;
  /** 將插入的程式碼（未加縮排的原始內容）。 */ inserts: Array<{ path: string; marker: string; text: string }>;
  /** 內容已存在而略過的插入。 */ skipped: Array<{ path: string; marker: string; reason: string }>;
  /** 需要手動處理的插入：找不到檔案或標記、標記重複。 */ manual: Array<{ path: string; marker: string; text: string; reason: string }>;
  /** 已存在、不會覆蓋的新增目標。 */ conflicts: string[];
  /** 每個要修改的檔案的原內容與套用全部插入後的內容，寫入時用來比對與還原。 */ edits: Array<{ path: string; before: string; after: string }>;
  /** 渲染後的後續提示。 */ next: string[];
}

/** 佔位符種類。 */
type Scope = Placeholder['scope'];
/** 全部佔位符種類。 */
const allScopes: readonly Scope[] = ['name', 'param', 'project'];

/** 專案層級的佔位符值：variables 加上規範名稱。 @param conventions 規範。 @returns {{project.*}} 的值。 */
export function projectValues(conventions: Conventions): Record<string, string> {
  return { ...conventions.variables, name: conventions.name };
}

/** 載入範本：驗證 recipe.json、資料夾名稱、範本檔是否存在、佔位符與 when 條件，所有錯誤一次列出。 @param input 範本代號、範本資料夾內容與規範。 @returns 載入結果。 */
export function loadRecipe({ id, files, conventions }: { id: string; files: ReadonlyMap<string, string>; conventions: Conventions }): ParseResult<LoadedRecipe> {
  const source = files.get('recipe.json');
  if (source === undefined) return { value: null, errors: [{ path: 'recipe.json', message: '缺少 recipe.json' }] };
  const parsed = parseRecipe(source);
  if (!parsed.value) return { value: null, errors: parsed.errors };
  const recipe = parsed.value;
  const errors: ConfigError[] = [];
  if (recipe.id !== id) errors.push({ path: 'recipe.json:id', message: `範本代號須與資料夾名稱 ${id} 相同` });
  const known: Record<'param' | 'project', ReadonlySet<string>> = {
    param: new Set(Object.keys(recipe.params)),
    project: new Set(Object.keys(projectValues(conventions))),
  };
  /** 檢查文字中的佔位符是否都能對應到值。 */
  const scan = ({ text, path, scopes }: { text: string; path: string; scopes: readonly Scope[] }) => {
    for (const placeholder of placeholdersIn(text)) {
      const allowed = scopes.includes(placeholder.scope) && (placeholder.scope === 'name'
        ? (nameCases as readonly string[]).includes(placeholder.key)
        : known[placeholder.scope].has(placeholder.key));
      if (!allowed) errors.push({ path, message: `未知或不允許的佔位符 ${placeholder.text}` });
    }
  };
  /** 檢查 when 條件引用的參數與型別。 */
  const checkWhen = ({ when, path }: { when: string | undefined; path: string }) => {
    if (when === undefined) return;
    const condition = parseWhen(when);
    const param = Object.hasOwn(recipe.params, condition.param) ? recipe.params[condition.param] : undefined;
    if (!param) errors.push({ path, message: `條件引用了未宣告的參數 ${condition.param}` });
    else if (condition.kind === 'flag' && param.type !== 'boolean') errors.push({ path, message: `${condition.param} 不是是非參數，請改用 ${condition.param}=值` });
    else if (condition.kind === 'equals' && param.type === 'boolean') errors.push({ path, message: `${condition.param} 是是非參數，請改用 ${condition.param} 或 !${condition.param}` });
    else if (condition.kind === 'equals' && param.type === 'enum' && !param.values.includes(condition.value)) errors.push({ path, message: `${condition.value} 不是 ${condition.param} 的選項` });
  };
  recipe.files.forEach((file, index) => {
    const template = files.get(file.template);
    if (template === undefined) errors.push({ path: `recipe.json:files[${index}].template`, message: `找不到範本檔 ${file.template}` });
    else scan({ text: template, path: file.template, scopes: allScopes });
    scan({ text: file.target, path: `recipe.json:files[${index}].target`, scopes: allScopes });
    checkWhen({ when: file.when, path: `recipe.json:files[${index}].when` });
  });
  recipe.inserts.forEach((insert, index) => {
    scan({ text: insert.target, path: `recipe.json:inserts[${index}].target`, scopes: allScopes });
    scan({ text: insert.text, path: `recipe.json:inserts[${index}].text`, scopes: allScopes });
    checkWhen({ when: insert.when, path: `recipe.json:inserts[${index}].when` });
  });
  recipe.next.forEach((note, index) => scan({ text: note, path: `recipe.json:next[${index}]`, scopes: allScopes }));
  for (const [key, param] of Object.entries(recipe.params)) {
    if (param.type === 'string' && param.default !== undefined) scan({ text: param.default, path: `recipe.json:params.${key}.default`, scopes: ['name', 'project'] });
  }
  return errors.length ? { value: null, errors } : { value: { recipe, templates: files }, errors: [] };
}

/** 解析範本參數旗標、套用預設值並驗證，所有錯誤一次列出。 @param input 範本、旗標、名稱寫法與專案變數。 @returns 參數值。 */
export function parseRecipeArgs({ recipe, args, names, project }: {
  recipe: Recipe; args: readonly string[]; names: NameVariants; project: Readonly<Record<string, string>>;
}): ParseResult<ParamValues> {
  const errors: ConfigError[] = [];
  const values: ParamValues = {};
  const has = (key: string) => Object.hasOwn(recipe.params, key);
  const rest = [...args];
  while (rest.length) {
    const arg = rest.shift() as string;
    if (!arg.startsWith('--')) {
      errors.push({ path: arg, message: '多餘的參數；範本參數須以 --名稱 指定' });
      continue;
    }
    const flag = arg.slice(2);
    const negated = flag.startsWith('no-') ? camelFromKebab(flag.slice(3)) : '';
    const isNegated = negated !== '' && has(negated) && recipe.params[negated].type === 'boolean';
    const key = isNegated ? negated : camelFromKebab(flag);
    if (!has(key)) {
      errors.push({ path: arg, message: `範本 ${recipe.id} 沒有這個參數` });
      /** 未知參數後面的值一併略過，避免同一個錯誤再被回報成「多餘的參數」。 */
      if (rest[0] !== undefined && !rest[0].startsWith('--')) rest.shift();
      continue;
    }
    if (Object.hasOwn(values, key)) {
      errors.push({ path: arg, message: '參數重複指定' });
      continue;
    }
    const param = recipe.params[key];
    if (param.type === 'boolean') {
      values[key] = !isNegated;
      continue;
    }
    const value = rest[0];
    if (value === undefined || value.startsWith('--')) {
      errors.push({ path: arg, message: '缺少參數值' });
      continue;
    }
    rest.shift();
    values[key] = value;
  }
  for (const [key, param] of Object.entries(recipe.params)) {
    const flag = `--${kebabFromCamel(key)}`;
    if (!Object.hasOwn(values, key)) {
      if (param.type === 'string' && param.default === undefined) {
        errors.push({ path: flag, message: '必填參數' });
        continue;
      }
      values[key] = param.type === 'string' ? renderTemplate({ text: param.default as string, values: { name: names, params: {}, project } }) : param.default;
    }
    const value = String(values[key]);
    if (param.type === 'string') {
      if (value.length === 0 || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) errors.push({ path: flag, message: '須為 1–200 字且不含換行或控制字元' });
      else if (param.pattern !== undefined && !new RegExp(param.pattern).test(value)) errors.push({ path: flag, message: `值 ${value} 不符合格式 ${param.pattern}` });
    } else if (param.type === 'enum' && !param.values.includes(value)) {
      errors.push({ path: flag, message: `須為 ${param.values.join('、')} 其中之一` });
    }
  }
  return errors.length ? { value: null, errors } : { value: values, errors: [] };
}

/** 判斷渲染後的路徑是否可以寫入：專案內、POSIX 相對路徑、沒有空段落或 . ..、不在 .studio/。 @param path 渲染後的路徑。 @returns 是否安全。 */
export function isSafeTarget(path: string): boolean {
  const segments = path.split('/');
  return !path.startsWith('/') && !/^[A-Za-z]:/.test(path) && !path.includes('\\') && !/[\u0000-\u001f]/.test(path)
    && segments.every(segment => segment !== '' && segment !== '.' && segment !== '..') && segments[0] !== '.studio';
}

/** 依範本與參數計算變更清單；不寫入任何檔案。 @param input 範本、名稱、參數、專案變數，以及查詢檔案是否存在與讀取文字的函式。 @returns 變更清單或範本錯誤。 */
export function planRecipe({ loaded, names, params, project, exists, readText }: {
  loaded: LoadedRecipe; names: NameVariants; params: ParamValues; project: Readonly<Record<string, string>>;
  exists: (path: string) => boolean; readText: (path: string) => string | null;
}): ParseResult<RecipePlan> {
  const { recipe, templates } = loaded;
  const render = (text: string) => renderTemplate({ text, values: { name: names, params, project } });
  const errors: ConfigError[] = [];
  const plan: RecipePlan = { create: [], inserts: [], skipped: [], manual: [], conflicts: [], edits: [], next: recipe.next.map(render) };
  const targets = new Set<string>();
  recipe.files.forEach((file, index) => {
    if (!evaluateWhen({ when: file.when, params })) return;
    const path = render(file.target);
    if (!isSafeTarget(path)) {
      errors.push({ path: `recipe.json:files[${index}].target`, message: `產生的路徑 ${path} 不在專案內或位於 .studio/` });
      return;
    }
    if (targets.has(path)) {
      errors.push({ path: `recipe.json:files[${index}].target`, message: `產生的路徑 ${path} 與其他檔案重複` });
      return;
    }
    targets.add(path);
    if (exists(path)) plan.conflicts.push(path);
    else plan.create.push({ path, text: render(templates.get(file.template) as string) });
  });
  /** 同一檔案的多段插入依序套用在同一份內容上。 */
  const contents = new Map<string, { before: string; after: string }>();
  recipe.inserts.forEach((insert, index) => {
    if (!evaluateWhen({ when: insert.when, params })) return;
    const path = render(insert.target);
    if (!isSafeTarget(path)) {
      errors.push({ path: `recipe.json:inserts[${index}].target`, message: `插入的目標 ${path} 不在專案內或位於 .studio/` });
      return;
    }
    const text = render(insert.text);
    let content = contents.get(path);
    if (!content) {
      const original = readText(path);
      if (original === null) {
        plan.manual.push({ path, marker: insert.marker, text, reason: '找不到目標檔案' });
        return;
      }
      content = { before: original, after: original };
      contents.set(path, content);
    }
    const result = planInsert({ text: content.after, marker: insert.marker, insert: text });
    if (result.status === 'inserted') {
      content.after = result.text;
      plan.inserts.push({ path, marker: insert.marker, text });
    } else if (result.status === 'exists') {
      plan.skipped.push({ path, marker: insert.marker, reason: '內容已存在' });
    } else {
      plan.manual.push({ path, marker: insert.marker, text, reason: result.reason });
    }
  });
  for (const [path, content] of contents) if (content.after !== content.before) plan.edits.push({ path, ...content });
  return errors.length ? { value: null, errors } : { value: plan, errors: [] };
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-recipes.test.ts && npm run check -w @workspace/studio-kit`
Expected: 4 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/recipes.ts tests/studio-kit-recipes.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入範本載入、參數解析與變更清單

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: 寫入與還原

**Files:**
- Create: `packages/studio-kit/src/apply.ts`
- Test: `tests/studio-kit-apply.test.ts`

**Interfaces:**
- Consumes: `RecipePlan`（Task 5）
- Produces: `type ApplyResult = { ok: true } | { ok: false; message: string }`、`applyPlan({ root, plan }: { root: string; plan: Pick<RecipePlan, 'create' | 'edits'> }): ApplyResult`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-apply.test.ts`：

```ts
/** @file 驗證變更清單寫入：新增與修改、寫入前檢查（符號連結、內容已變）、中途失敗全部還原。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { applyPlan } from '../packages/studio-kit/src/apply';

/** 測試結束時刪除的暫存資料夾。 */
const temps: string[] = [];
after(async () => { await Promise.all(temps.map(path => rm(path, { recursive: true, force: true }))); });

/** 建立含 src/app.ts 的暫存專案。 @returns 專案根目錄。 */
async function project() {
  const root = await mkdtemp(join(tmpdir(), 'studio-apply-'));
  temps.push(root);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/app.ts'), 'before\n');
  return root;
}

test('新增檔案（含新資料夾）並修改既有檔案', async () => {
  const root = await project();
  const result = applyPlan({ root, plan: { create: [{ path: 'src/orders/orders.ts', text: 'new\n' }], edits: [{ path: 'src/app.ts', before: 'before\n', after: 'after\n' }] } });
  assert.deepEqual(result, { ok: true });
  assert.equal(readFileSync(join(root, 'src/orders/orders.ts'), 'utf8'), 'new\n');
  assert.equal(readFileSync(join(root, 'src/app.ts'), 'utf8'), 'after\n');
});

test('路徑經過符號連結或要修改的檔案已變更時，不寫入任何檔案', async () => {
  const root = await project();
  const outside = await mkdtemp(join(tmpdir(), 'studio-outside-'));
  temps.push(outside);
  symlinkSync(outside, join(root, 'linked'), 'dir');
  const viaLink = applyPlan({ root, plan: { create: [{ path: 'src/ok.ts', text: 'x' }, { path: 'linked/x.ts', text: 'x' }], edits: [] } });
  assert.equal(viaLink.ok, false);
  assert.equal(existsSync(join(root, 'src/ok.ts')), false);
  assert.equal(existsSync(join(outside, 'x.ts')), false);
  const stale = applyPlan({ root, plan: { create: [{ path: 'src/ok.ts', text: 'x' }], edits: [{ path: 'src/app.ts', before: 'other\n', after: 'after\n' }] } });
  assert.equal(stale.ok, false);
  assert.match(stale.ok ? '' : stale.message, /已被修改/);
  assert.equal(existsSync(join(root, 'src/ok.ts')), false);
});

test('寫入中途失敗時刪除新建檔案與資料夾、還原修改過的檔案', async context => {
  if (process.getuid?.() === 0) return context.skip('root 不受檔案權限限制');
  const root = await project();
  writeFileSync(join(root, 'src/readonly.ts'), 'locked\n');
  chmodSync(join(root, 'src/readonly.ts'), 0o444);
  const result = applyPlan({ root, plan: {
    create: [{ path: 'src/orders/orders.ts', text: 'new\n' }],
    edits: [{ path: 'src/app.ts', before: 'before\n', after: 'after\n' }, { path: 'src/readonly.ts', before: 'locked\n', after: 'changed\n' }],
  } });
  chmodSync(join(root, 'src/readonly.ts'), 0o644);
  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.message, /已還原/);
  assert.equal(existsSync(join(root, 'src/orders')), false);
  assert.equal(readFileSync(join(root, 'src/app.ts'), 'utf8'), 'before\n');
  assert.equal(readFileSync(join(root, 'src/readonly.ts'), 'utf8'), 'locked\n');
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-apply.test.ts`
Expected: FAIL，找不到 `apply` 模組。

- [ ] **Step 3: 實作**

`packages/studio-kit/src/apply.ts`：

```ts
/** @file 依變更清單寫入專案：寫入前確認路徑沒有經過符號連結、要修改的檔案仍是產生清單時的內容；任何一步失敗就還原本次所有變更。訊息只含專案相對路徑。 */
import { lstatSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RecipePlan } from './recipes';

/** 寫入結果。 */
export type ApplyResult = { ok: true } | { ok: false; message: string };

/** 確認專案內路徑的每一層上層資料夾都不是符號連結或檔案；不存在的層級稍後會建立，視為安全。 @param input 專案根目錄與相對路徑。 @returns 是否安全。 */
function safeParents({ root, path }: { root: string; path: string }): boolean {
  let current = root;
  for (const segment of path.split('/').slice(0, -1)) {
    current = join(current, segment);
    let info;
    try {
      info = lstatSync(current);
    } catch {
      return true;
    }
    if (info.isSymbolicLink() || !info.isDirectory()) return false;
  }
  return true;
}

/** 寫入新增與修改；失敗時還原。 @param input 專案根目錄與變更清單。 @returns 寫入結果。 */
export function applyPlan({ root, plan }: { root: string; plan: Pick<RecipePlan, 'create' | 'edits'> }): ApplyResult {
  for (const { path } of [...plan.create, ...plan.edits]) {
    if (!safeParents({ root, path })) return { ok: false, message: `路徑經過符號連結或非資料夾，未寫入任何檔案：${path}` };
  }
  for (const edit of plan.edits) {
    let info;
    try {
      info = lstatSync(join(root, edit.path));
    } catch {
      return { ok: false, message: `要修改的檔案已不存在，未寫入任何檔案：${edit.path}` };
    }
    if (!info.isFile()) return { ok: false, message: `要修改的檔案不是一般檔案，未寫入任何檔案：${edit.path}` };
    if (readFileSync(join(root, edit.path), 'utf8') !== edit.before) return { ok: false, message: `檔案在產生清單後已被修改，未寫入任何檔案：${edit.path}` };
  }
  const createdFiles: string[] = [];
  const createdDirectories: string[] = [];
  const modified: Array<{ path: string; before: string }> = [];
  let current = '';
  try {
    for (const file of plan.create) {
      current = file.path;
      let directory = root;
      for (const segment of file.path.split('/').slice(0, -1)) {
        directory = join(directory, segment);
        try {
          lstatSync(directory);
        } catch {
          mkdirSync(directory);
          createdDirectories.push(directory);
        }
      }
      writeFileSync(join(root, file.path), file.text, { flag: 'wx' });
      createdFiles.push(join(root, file.path));
    }
    for (const edit of plan.edits) {
      current = edit.path;
      modified.push(edit);
      writeFileSync(join(root, edit.path), edit.after);
    }
    return { ok: true };
  } catch {
    for (const edit of modified.reverse()) {
      try {
        writeFileSync(join(root, edit.path), edit.before);
      } catch {
        // 原本就無法寫入的檔案內容沒有改變，不需還原。
      }
    }
    for (const file of createdFiles.reverse()) rmSync(file, { force: true });
    for (const directory of createdDirectories.reverse()) {
      try {
        rmdirSync(directory);
      } catch {
        // 資料夾中有其他檔案時保留。
      }
    }
    return { ok: false, message: `寫入 ${current} 失敗，已還原本次所有變更` };
  }
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-apply.test.ts && npm run check -w @workspace/studio-kit`
Expected: 3 個測試 PASS（以 root 執行時第 3 個顯示 skipped）；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/apply.ts tests/studio-kit-apply.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入變更清單寫入與失敗還原

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: `new` 的報告與輸出

**Files:**
- Create: `packages/studio-kit/src/new-report.ts`
- Test: `tests/studio-kit-new-report.test.ts`

**Interfaces:**
- Consumes: `RecipePlan`（Task 5）、`ParamValues`（Task 2）、`kebabFromCamel`（Task 2）、`Recipe`、`ConfigError`（Task 1）、`CheckReport`、`formatText`（既有 report.ts）
- Produces:
  - `interface NewReport { recipe: { id: string; name: string } | null; name: string; params: ParamValues; create: string[]; modify: Array<{ path: string; marker: string; text: string }>; skipped: Array<{ path: string; marker: string; reason: string }>; manual: Array<{ path: string; marker: string; text: string; reason: string }>; conflicts: string[]; applied: boolean; check: CheckReport | null; next: string[]; errors: ConfigError[] }`
  - `interface RecipeListEntry { id: string; name: string; description: string; params: Recipe['params'] }`
  - `newReportFromPlan({ recipe, name, params, plan }: { recipe: Recipe; name: string; params: ParamValues; plan: RecipePlan }): NewReport`
  - `emptyNewReport(errors: ConfigError[]): NewReport`
  - `exitCodeOfNew({ report, yes }: { report: NewReport; yes: boolean }): 0 | 1 | 2`
  - `formatNewText({ report, color }: { report: NewReport; color: boolean }): string`
  - `formatRecipeList({ entries, errors }: { entries: RecipeListEntry[]; errors: ConfigError[] }): string`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-new-report.test.ts`：

```ts
/** @file 驗證 new 的報告組成、結束碼、文字輸出與範本清單輸出。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyNewReport, exitCodeOfNew, formatNewText, formatRecipeList, newReportFromPlan } from '../packages/studio-kit/src/new-report';
import type { CheckReport } from '../packages/studio-kit/src/report';
import { parseRecipe, type Recipe } from '../packages/studio-kit/src/validation';

const recipe = parseRecipe(JSON.stringify({
  schemaVersion: 1, id: 'api-module', name: 'API 模組', description: '建立模組',
  params: { withTests: { type: 'boolean', default: true, description: '產生測試' }, kind: { type: 'enum', values: ['read', 'crud'], default: 'read', description: '種類' }, route: { type: 'string', description: '路由' } },
  files: [{ template: 'a.tpl', target: 'a.ts' }],
})).value as Recipe;

const plan = {
  create: [{ path: 'src/orders.ts', text: 'x' }],
  inserts: [{ path: 'src/app.ts', marker: 'studio:list', text: 'Orders,' }],
  skipped: [{ path: 'src/app.ts', marker: 'studio:imports', reason: '內容已存在' }],
  manual: [{ path: 'src/menu.ts', marker: 'studio:menu', text: 'a\nb', reason: '找不到標記 studio:menu' }],
  conflicts: [],
  edits: [],
  next: ['請新增 migration'],
};

test('由變更清單組成報告，結束碼依錯誤、衝突與寫入後檢查決定', () => {
  const report = newReportFromPlan({ recipe, name: 'orders', params: { withTests: true }, plan });
  assert.deepEqual(report.recipe, { id: 'api-module', name: 'API 模組' });
  assert.deepEqual(report.create, ['src/orders.ts']);
  assert.deepEqual(report.modify, [{ path: 'src/app.ts', marker: 'studio:list', text: 'Orders,' }]);
  assert.equal(report.applied, false);
  assert.equal(exitCodeOfNew({ report, yes: false }), 0);
  assert.equal(exitCodeOfNew({ report: { ...report, conflicts: ['src/orders.ts'] }, yes: false }), 0);
  assert.equal(exitCodeOfNew({ report: { ...report, conflicts: ['src/orders.ts'] }, yes: true }), 1);
  assert.equal(exitCodeOfNew({ report: { ...report, applied: true, check: { ok: false } as CheckReport }, yes: true }), 1);
  assert.equal(exitCodeOfNew({ report: emptyNewReport([{ path: '--route', message: '必填參數' }]), yes: true }), 2);
});

test('文字輸出列出新增、修改、略過、手動、提示，預覽時說明加 --yes', () => {
  const text = formatNewText({ report: newReportFromPlan({ recipe, name: 'orders', params: { withTests: true, kind: 'read' }, plan }), color: false });
  assert.match(text, /^studio new：api-module（API 模組）orders\n參數：withTests=true、kind=read\n/);
  assert.match(text, /\+ 新增  src\/orders\.ts/);
  assert.match(text, /~ 修改  src\/app\.ts（studio:list）/);
  assert.match(text, /= 略過  src\/app\.ts（studio:imports）：內容已存在/);
  assert.match(text, /! 手動  src\/menu\.ts（studio:menu）：找不到標記 studio:menu\n {4}請加入：\n {8}a\n {8}b/);
  assert.match(text, /結果：尚未寫入；確認清單後加上 --yes 套用/);
  assert.match(text, /後續：\n {4}- 請新增 migration\n$/);
  assert.ok(!text.includes('\u001b['));
  const failed = formatNewText({ report: emptyNewReport([{ path: '--route', message: '必填參數' }]), color: false });
  assert.match(failed, /✗ 錯誤  --route\n {4}必填參數\n結果：有 1 個錯誤，未寫入任何檔案\n$/);
});

test('範本清單列出參數用法與預設值；沒有範本時說明', () => {
  const text = formatRecipeList({ entries: [{ id: recipe.id, name: recipe.name, description: recipe.description, params: recipe.params }], errors: [] });
  assert.match(text, /api-module  API 模組：建立模組/);
  assert.match(text, /--with-tests \/ --no-with-tests（預設 true）產生測試/);
  assert.match(text, /--kind read\|crud（預設 read）種類/);
  assert.match(text, /--route <值>（必填）路由/);
  assert.equal(formatRecipeList({ entries: [], errors: [] }), '此專案沒有範本\n');
  assert.match(formatRecipeList({ entries: [], errors: [{ path: 'bad/recipe.json:id', message: '錯' }] }), /✗ 範本設定錯誤  bad\/recipe\.json:id/);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-new-report.test.ts`
Expected: FAIL，找不到 `new-report` 模組。

- [ ] **Step 3: 實作**

`packages/studio-kit/src/new-report.ts`：

```ts
/** @file studio new 的報告組成、結束碼與文字輸出；純函式，不讀寫檔案。 */
import { kebabFromCamel } from './names';
import type { RecipePlan } from './recipes';
import { formatText, type CheckReport } from './report';
import type { ParamValues } from './template';
import type { ConfigError, Recipe } from './validation';

/** 訊息與內容的縮排。 */
const indent = '    ';

/** studio new 的完整報告；--json 直接輸出此物件。 */
export interface NewReport {
  /** 使用的範本；範本尚未載入就失敗時為 null。 */ recipe: { id: string; name: string } | null;
  /** 功能名稱。 */ name: string;
  /** 套用預設值後的參數。 */ params: ParamValues;
  /** 新增的檔案。 */ create: string[];
  /** 插入的程式碼。 */ modify: Array<{ path: string; marker: string; text: string }>;
  /** 內容已存在而略過的插入。 */ skipped: Array<{ path: string; marker: string; reason: string }>;
  /** 需要手動處理的插入。 */ manual: Array<{ path: string; marker: string; text: string; reason: string }>;
  /** 已存在、不會覆蓋的檔案。 */ conflicts: string[];
  /** 是否已寫入。 */ applied: boolean;
  /** 寫入後的規範檢查；未寫入時為 null。 */ check: CheckReport | null;
  /** 後續提示。 */ next: string[];
  /** 規範、範本、參數或寫入錯誤。 */ errors: ConfigError[];
}

/** new --list 的一筆範本。 */
export interface RecipeListEntry {
  /** 範本代號。 */ id: string;
  /** 顯示名稱。 */ name: string;
  /** 說明。 */ description: string;
  /** 參數定義。 */ params: Recipe['params'];
}

/** 由變更清單組成尚未寫入的報告。 @param input 範本、名稱、參數與變更清單。 @returns 報告。 */
export function newReportFromPlan({ recipe, name, params, plan }: { recipe: Recipe; name: string; params: ParamValues; plan: RecipePlan }): NewReport {
  return {
    recipe: { id: recipe.id, name: recipe.name }, name, params,
    create: plan.create.map(file => file.path), modify: plan.inserts, skipped: plan.skipped, manual: plan.manual,
    conflicts: plan.conflicts, applied: false, check: null, next: plan.next, errors: [],
  };
}

/** 尚未產生變更清單就失敗時的報告。 @param errors 錯誤。 @returns 報告。 */
export function emptyNewReport(errors: ConfigError[]): NewReport {
  return { recipe: null, name: '', params: {}, create: [], modify: [], skipped: [], manual: [], conflicts: [], applied: false, check: null, next: [], errors };
}

/** 決定結束碼。 @param input 報告與是否要求寫入。 @returns 0 成功、1 衝突或檢查失敗、2 錯誤。 */
export function exitCodeOfNew({ report, yes }: { report: NewReport; yes: boolean }): 0 | 1 | 2 {
  if (report.errors.length) return 2;
  if (yes && report.conflicts.length) return 1;
  if (report.check && !report.check.ok) return 1;
  return 0;
}

/** 輸出 studio new 的文字報告。 @param input 報告與是否輸出色碼。 @returns 以換行結尾的文字。 */
export function formatNewText({ report, color }: { report: NewReport; color: boolean }): string {
  const paint = (code: string) => (value: string) => (color ? `\u001b[${code}m${value}\u001b[0m` : value);
  const red = paint('31');
  const green = paint('32');
  const yellow = paint('33');
  const dim = paint('2');
  const lines: string[] = [];
  if (report.recipe) {
    lines.push(`studio new：${report.recipe.id}（${report.recipe.name}）${report.name}`);
    const params = Object.entries(report.params).map(([key, value]) => `${key}=${String(value)}`);
    if (params.length) lines.push(`參數：${params.join('、')}`);
  }
  for (const path of report.create) lines.push(`${green('+')} 新增  ${path}`);
  for (const item of report.modify) lines.push(`${green('~')} 修改  ${item.path}（${item.marker}）`);
  for (const item of report.skipped) lines.push(`${dim('=')} 略過  ${item.path}（${item.marker}）：${item.reason}`);
  for (const item of report.manual) lines.push(`${yellow('!')} 手動  ${item.path}（${item.marker}）：${item.reason}`, `${indent}請加入：`, ...item.text.split('\n').map(line => indent + indent + line));
  for (const path of report.conflicts) lines.push(`${red('✗')} 衝突  ${path}：檔案已存在`);
  for (const error of report.errors) lines.push(`${red('✗')} 錯誤  ${error.path}`, `${indent}${error.message}`);
  if (report.errors.length) lines.push(`結果：有 ${report.errors.length} 個錯誤，未寫入任何檔案`);
  else if (report.applied) lines.push(`結果：已新增 ${report.create.length} 個檔案、插入 ${report.modify.length} 處`);
  else if (report.conflicts.length) lines.push(`結果：有 ${report.conflicts.length} 個檔案已存在，不會寫入任何檔案`);
  else lines.push('結果：尚未寫入；確認清單後加上 --yes 套用');
  if (report.check) lines.push('', formatText({ report: report.check, color }).trimEnd());
  if (report.next.length) lines.push('後續：', ...report.next.map(note => `${indent}- ${note}`));
  return `${lines.join('\n')}\n`;
}

/** 輸出 new --list 的範本清單。 @param input 範本與載入錯誤。 @returns 以換行結尾的文字。 */
export function formatRecipeList({ entries, errors }: { entries: RecipeListEntry[]; errors: ConfigError[] }): string {
  const lines: string[] = [];
  if (!entries.length && !errors.length) lines.push('此專案沒有範本');
  for (const entry of entries) {
    lines.push(`${entry.id}  ${entry.name}：${entry.description}`);
    for (const [key, param] of Object.entries(entry.params)) {
      const flag = `--${kebabFromCamel(key)}`;
      const usage = param.type === 'boolean' ? `${flag} / --no-${kebabFromCamel(key)}` : param.type === 'enum' ? `${flag} ${param.values.join('|')}` : `${flag} <值>`;
      const fallback = param.type === 'string' && param.default === undefined ? '必填' : `預設 ${String(param.default)}`;
      lines.push(`${indent}${usage}（${fallback}）${param.description}`);
    }
  }
  for (const error of errors) lines.push(`✗ 範本設定錯誤  ${error.path}`, `${indent}${error.message}`);
  return `${lines.join('\n')}\n`;
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-new-report.test.ts && npm run check -w @workspace/studio-kit`
Expected: 3 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/new-report.ts tests/studio-kit-new-report.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 new 的報告與文字輸出

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: `new` 子指令與端對端測試

**Files:**
- Modify: `packages/studio-kit/src/cli.ts`
- Test: `tests/studio-kit-new-cli.test.ts`

**Interfaces:**
- Consumes: `loadRecipe`、`parseRecipeArgs`、`planRecipe`、`projectValues`（Task 5）；`applyPlan`（Task 6）；`NewReport`、`newReportFromPlan`、`emptyNewReport`、`exitCodeOfNew`、`formatNewText`、`formatRecipeList`、`RecipeListEntry`（Task 7）；`nameVariants`（Task 2）；`checkLock`、`recipesDirectory`（Task 4）；既有 `checkProject`、`buildReport`、`listFiles`、`createReader`、`typeScriptLoader`、`findRoot`
- Produces: `CliOptions.command` 增加 `'new'`，新增欄位 `yes: boolean`、`list: boolean`、`newArgs: string[]`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-new-cli.test.ts`：

```ts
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
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-new-cli.test.ts`
Expected: FAIL，`new` 被當成不認得的指令（結束碼 2，stdout 不是 JSON）。

- [ ] **Step 3: 實作 `cli.ts`**

1. import 區改為：

```ts
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyPlan } from './apply';
import { runCommands } from './commands';
import { checkProject } from './engine';
import { changedFiles, createReader, findRoot, listFiles, maxFileBytes, typeScriptLoader, type FileListing } from './files';
import { checkLock, conventionsPath, createLock, lockPath, recipesDirectory } from './lock';
import { nameVariants } from './names';
import { emptyNewReport, exitCodeOfNew, formatNewText, formatRecipeList, newReportFromPlan, type NewReport, type RecipeListEntry } from './new-report';
import { loadRecipe, parseRecipeArgs, planRecipe, projectValues } from './recipes';
import { buildReport, exitCodeOf, formatText } from './report';
import { parseConventions, parseLock, type ConfigError, type Conventions } from './validation';
import { toolVersion } from './version';
```

2. `CliOptions` 改為：

```ts
/** 解析後的指令列參數。 */
export interface CliOptions {
  /** 要執行的子指令。 */ command: 'check' | 'lock' | 'new' | 'version' | 'help';
  /** 只檢查 git 變動的檔案。 */ changed: boolean;
  /** 輸出 JSON 報告。 */ json: boolean;
  /** 是否執行規範宣告的外部指令。 */ commands: boolean;
  /** 工具錯誤時輸出堆疊。 */ debug: boolean;
  /** --root 指定的專案根目錄。 */ root?: string;
  /** new：確認寫入。 */ yes: boolean;
  /** new：列出範本。 */ list: boolean;
  /** new：範本代號、功能名稱與範本參數，依出現順序保留。 */ newArgs: string[];
}
```

3. `helpText` 改為：

```ts
export const helpText = `用法：node .studio/studio.mjs <指令> [選項]

指令：
  check            檢查專案是否符合 .studio/conventions.json
  lock             記錄規範檔、固定檔與範本檔的雜湊（由負責人確認規範後執行）
  new              依 .studio/recipes 的範本產生功能骨架（先列出變更，加 --yes 才寫入）

選項：
  --changed        只檢查 git 變動的檔案（check）
  --json           輸出 JSON 報告（check、new）
  --no-commands    略過規範宣告的外部檢查指令（check）
  --root <path>    指定專案根目錄
  --debug          工具發生錯誤時輸出堆疊
  --version        顯示工具版本

new 的用法：
  new --list                         列出可用範本與參數
  new <範本> <功能名稱> [--參數 值]   預覽變更；功能名稱使用 kebab-case
  加上 --yes 寫入；是非參數用 --x 或 --no-x

已知限制：C# 未經 using、直接寫完整命名空間的引用，以及以字串拼接的動態 import/require，不會被依賴檢查偵測。
`;
```

4. `commandNames` 改為 `['check', 'lock', 'new', 'version', 'help'] as const;`，`parseArgs` 換成：

```ts
/** 解析指令列參數；未知參數或指令回傳錯誤。new 之後的其他參數保留給範本參數解析。 @param argv 不含 node 與腳本路徑的參數。 @returns 參數或錯誤。 */
export function parseArgs(argv: readonly string[]): CliOptions | { error: string } {
  const options: CliOptions = { command: 'help', changed: false, json: false, commands: true, debug: false, yes: false, list: false, newArgs: [] };
  const rest = [...argv];
  let named: string | undefined;
  /** --help、--version 不論出現的位置都優先於子指令，且不受其他旗標組合限制。 */
  let help = false;
  let version = false;
  while (rest.length) {
    const arg = rest.shift() as string;
    if (arg === '--changed') options.changed = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--no-commands') options.commands = false;
    else if (arg === '--debug') options.debug = true;
    else if (arg === '--yes') options.yes = true;
    else if (arg === '--list') options.list = true;
    else if (arg === '--root') {
      const value = rest.shift();
      if (!value) return { error: '--root 需要指定路徑' };
      options.root = value;
    } else if (arg === '--version') version = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else if (!arg.startsWith('-') && !named) named = arg;
    else if (named === 'new') options.newArgs.push(arg);
    else return { error: `不認得的參數 ${arg}` };
  }
  if (help || version) return { ...options, command: help ? 'help' : 'version' };
  const command = commandNames.find(name => name === (named ?? 'help'));
  if (!command) return { error: `不認得的指令 ${named}` };
  options.command = command;
  if (command !== 'check' && (options.changed || !options.commands)) return { error: '--changed、--no-commands 只能搭配 check 使用' };
  if (command !== 'check' && command !== 'new' && options.json) return { error: '--json 只能搭配 check 或 new 使用' };
  if (command !== 'new' && (options.yes || options.list)) return { error: '--yes、--list 只能搭配 new 使用' };
  return options;
}
```

5. 在 `runLock` 之前加入：

```ts
/** 列出有 recipe.json 的範本代號。 @param files 專案檔案清單。 @returns 排序後的範本代號。 */
function recipeIds(files: readonly string[]): string[] {
  return files
    .filter(path => path.startsWith(recipesDirectory))
    .map(path => path.slice(recipesDirectory.length).split('/'))
    .filter(parts => parts.length === 2 && parts[1] === 'recipe.json')
    .map(parts => parts[0])
    .sort();
}

/** 讀取一個範本資料夾的所有檔案，鍵為相對於範本資料夾的路徑。 @param input 專案根目錄、範本代號與檔案清單。 @returns 範本資料夾內容。 */
function readRecipeFiles({ root, id, files }: { root: string; id: string; files: readonly string[] }): Map<string, string> {
  const prefix = `${recipesDirectory}${id}/`;
  return new Map(files.filter(path => path.startsWith(prefix)).map(path => [path.slice(prefix.length), readFileSync(join(root, path), 'utf8')]));
}

/** 確認規範與範本已由負責人 lock；回傳未核准的原因。 @param input 專案根目錄、規範原文與檔案清單。 @returns 錯誤；空陣列代表已核准。 */
function approvalErrors({ root, conventionsText, listing }: { root: string; conventionsText: string; listing: FileListing }): ConfigError[] {
  const lockText = readOptional(join(root, lockPath));
  if (lockText === null) return [{ path: lockPath, message: '尚未建立 .studio/lock.json，請由負責人確認規範後執行 studio lock' }];
  const parsedLock = parseLock(lockText);
  if (!parsedLock.value) return parsedLock.errors;
  const read = createReader({ root });
  const recipes = new Map<string, string>();
  for (const path of listing.files) {
    if (!path.startsWith(recipesDirectory)) continue;
    const result = read(path);
    if ('text' in result) recipes.set(path, result.text);
  }
  return checkLock({ conventionsText, lock: parsedLock.value, recipes }).map(finding => ({ path: finding.path, message: finding.message }));
}

/** 讀取專案內的一般檔案；不存在、符號連結或非一般檔案回傳 null。 @param input 專案根目錄與相對路徑。 @returns 檔案文字或 null。 */
function readRegularFile({ root, path }: { root: string; path: string }): string | null {
  try {
    if (!lstatSync(join(root, path)).isFile()) return null;
    return readFileSync(join(root, path), 'utf8');
  } catch {
    return null;
  }
}

/** 判斷專案內路徑是否已存在（含符號連結與資料夾）。 @param input 專案根目錄與相對路徑。 @returns 是否存在。 */
function pathExists({ root, path }: { root: string; path: string }): boolean {
  try {
    lstatSync(join(root, path));
    return true;
  } catch {
    return false;
  }
}

/** 執行 new --list。 @param input 專案根目錄、規範、檔案清單、參數與輸入輸出。 @returns 結束碼。 */
function runList({ root, conventions, listing, options, io }: { root: string; conventions: Conventions; listing: FileListing; options: CliOptions; io: CliIo }): number {
  const entries: RecipeListEntry[] = [];
  const errors: ConfigError[] = [];
  for (const id of recipeIds(listing.files)) {
    const loaded = loadRecipe({ id, files: readRecipeFiles({ root, id, files: listing.files }), conventions });
    if (loaded.value) {
      const { recipe } = loaded.value;
      entries.push({ id: recipe.id, name: recipe.name, description: recipe.description, params: recipe.params });
    } else {
      errors.push(...loaded.errors.map(error => ({ path: `${id}/${error.path}`, message: error.message })));
    }
  }
  io.stdout(options.json ? `${JSON.stringify({ recipes: entries, errors }, null, 2)}\n` : formatRecipeList({ entries, errors }));
  return errors.length ? 2 : 0;
}

/** 執行 studio new：確認核准、載入範本、解析參數、產生變更清單，加 --yes 時寫入並檢查。 @param input 專案根目錄、參數與輸入輸出。 @returns 結束碼。 */
function runNew({ root, options, io }: { root: string; options: CliOptions; io: CliIo }): number {
  const emit = (report: NewReport) => {
    io.stdout(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatNewText({ report, color: io.color }));
    return exitCodeOfNew({ report, yes: options.yes });
  };
  const fail = (errors: ConfigError[]) => emit(emptyNewReport(errors));
  const conventionsText = readFileSync(join(root, conventionsPath), 'utf8');
  const parsed = parseConventions(conventionsText);
  if (!parsed.value) return fail(parsed.errors);
  const conventions = parsed.value;
  const listing = listFiles({ root });
  const unapproved = approvalErrors({ root, conventionsText, listing });
  if (unapproved.length) return fail(unapproved);
  if (options.list) return runList({ root, conventions, listing, options, io });

  const [id, name, ...rest] = options.newArgs;
  if (!id || id.startsWith('--') || !name || name.startsWith('--')) {
    return fail([{ path: '(參數)', message: '用法：studio new <範本> <功能名稱> [--參數 值]…；可用 studio new --list 查看範本' }]);
  }
  const available = recipeIds(listing.files);
  if (!available.includes(id)) return fail([{ path: '(參數)', message: `找不到範本 ${id}，可用範本：${available.join('、') || '（無）'}` }]);
  const loaded = loadRecipe({ id, files: readRecipeFiles({ root, id, files: listing.files }), conventions });
  if (!loaded.value) return fail(loaded.errors);
  const names = nameVariants(name);
  if (!names) return fail([{ path: '(功能名稱)', message: '功能名稱須為 kebab-case（小寫英數字與連字號，1–64 字），例如 customer-orders' }]);
  const project = projectValues(conventions);
  const params = parseRecipeArgs({ recipe: loaded.value.recipe, args: rest, names, project });
  if (!params.value) return fail(params.errors);
  const planned = planRecipe({
    loaded: loaded.value, names, params: params.value, project,
    exists: path => pathExists({ root, path }),
    readText: path => readRegularFile({ root, path }),
  });
  if (!planned.value) return fail(planned.errors);
  const plan = planned.value;
  const report = newReportFromPlan({ recipe: loaded.value.recipe, name, params: params.value, plan });
  if (!options.yes || plan.conflicts.length) return emit(report);

  const applied = applyPlan({ root, plan });
  if (!applied.ok) return emit({ ...report, errors: [{ path: '(寫入)', message: applied.message }] });
  const touched = [...plan.create.map(file => file.path), ...plan.edits.map(edit => edit.path)];
  const after = listFiles({ root });
  const result = checkProject({
    conventionsText,
    lockText: readOptional(join(root, lockPath)),
    files: after.files,
    skipped: after.skipped,
    read: createReader({ root }),
    changed: touched,
    loadTypeScript: typeScriptLoader({ root }),
  });
  return emit({ ...report, applied: true, check: buildReport({ result, commands: [], mode: 'changed', toolVersion }) });
}
```

6. `main` 中派送改為：

```ts
    if (options.command === 'lock') return runLock({ root, io });
    if (options.command === 'new') return runNew({ root, options, io });
    return await runCheck({ root, options, io });
```

- [ ] **Step 4: 執行測試、型別檢查與既有 CLI 測試**

Run: `node --import tsx --test tests/studio-kit-new-cli.test.ts tests/studio-kit-cli.test.ts && npm run check -w @workspace/studio-kit`
Expected: 新測試 6 個 PASS、既有 CLI 測試全 PASS；`tsc` 無錯誤。若既有 `parseArgs` 測試斷言舊錯誤訊息 `--changed、--json、--no-commands 只能搭配 check 使用`，更新為新訊息並在報告說明。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/cli.ts tests/studio-kit-new-cli.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 new 子指令：預覽、寫入、自動檢查

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 9: 範例範本與跨技術棧驗證

**Files:**
- Create: `tests/fixtures/studio-kit/nest-recipes/.studio/conventions.json`
- Create: `tests/fixtures/studio-kit/nest-recipes/apps/api/src/app.module.ts`
- Create: `tests/fixtures/studio-kit/nest-recipes/apps/api/src/modules/status/status.module.ts`
- Create: `tests/fixtures/studio-kit/nest-recipes/.studio/recipes/api-module/recipe.json`
- Create: `tests/fixtures/studio-kit/nest-recipes/.studio/recipes/api-module/controller.ts.tpl`
- Create: `tests/fixtures/studio-kit/nest-recipes/.studio/recipes/api-module/service.ts.tpl`
- Create: `tests/fixtures/studio-kit/nest-recipes/.studio/recipes/api-module/module.ts.tpl`
- Create: `tests/fixtures/studio-kit/nest-recipes/.studio/recipes/api-module/service.test.ts.tpl`
- Create: `tests/fixtures/studio-kit/nest-recipes/.studio/recipes/ui-component/recipe.json`
- Create: `tests/fixtures/studio-kit/nest-recipes/.studio/recipes/ui-component/Component.tsx.tpl`
- Modify: `tests/fixtures/studio-kit/aspnet-api/.studio/conventions.json`（加 `variables`）
- Modify: `tests/fixtures/studio-kit/aspnet-api/src/Api/Program.cs`
- Create: `tests/fixtures/studio-kit/aspnet-api/.studio/recipes/api-feature/recipe.json`
- Create: `tests/fixtures/studio-kit/aspnet-api/.studio/recipes/api-feature/Controller.cs.tpl`
- Create: `tests/fixtures/studio-kit/aspnet-api/.studio/recipes/api-feature/Service.cs.tpl`
- Create: `tests/fixtures/studio-kit/aspnet-api/.studio/recipes/api-feature/Validator.cs.tpl`
- Modify: `tests/studio-kit-fixtures.test.ts`（檔尾新增兩個測試）

**Interfaces:**
- Consumes: 打包後的 CLI（`buildStudio`）、`new`／`lock`／`check` 子指令

- [ ] **Step 1: 建立 NestJS 範例**

`tests/fixtures/studio-kit/nest-recipes/.studio/conventions.json`：

```json
{
  "schemaVersion": 1,
  "name": "nest-recipes",
  "version": "1.0.0",
  "description": "studio new 範例：NestJS 後端模組與共用 UI 元件",
  "layers": {
    "api-controllers": { "include": "apps/api/src/**/*.controller.ts", "description": "HTTP 端點，只處理請求與回應" },
    "api-repositories": { "include": "**/*.repository.ts", "description": "資料存取" }
  },
  "boundaries": [{ "from": "api-controllers", "forbid": ["api-repositories"], "message": "Controller 只能透過 service 存取資料" }],
  "naming": [
    { "include": "apps/api/src/**/*.ts", "style": "kebab-case" },
    { "include": "apps/web/src/components/**/*.tsx", "style": "PascalCase" }
  ],
  "headers": [
    { "include": "apps/**/*.{ts,tsx}", "pattern": "^/\\*\\* @file [^\\r\\n]+\\*/", "message": "第一行須有 @file 文件註解" },
    { "include": "tests/**/*.ts", "pattern": "^/\\*\\* @file [^\\r\\n]+\\*/", "message": "第一行須有 @file 文件註解" }
  ],
  "content": [
    { "include": "apps/**/*.{ts,tsx}", "forbid": ":\\s*any\\b", "message": "請使用明確型別或 unknown" },
    { "include": "tests/**/*.ts", "forbid": ":\\s*any\\b", "message": "請使用明確型別或 unknown" },
    { "include": "apps/**/*.{ts,tsx}", "forbid": "[ \\t]+$", "message": "移除行尾空白" },
    { "include": "tests/**/*.ts", "forbid": "[ \\t]+$", "message": "移除行尾空白" }
  ]
}
```

`tests/fixtures/studio-kit/nest-recipes/apps/api/src/app.module.ts`：

```ts
/** @file 組合後端模組；新增功能由 studio new 在標記處註冊。 */
import { Module } from '@nestjs/common';
import { StatusModule } from './modules/status/status.module';
// studio:module-imports

/** 後端根模組。 */
@Module({
  imports: [
    StatusModule,
    // studio:module-list
  ],
})
export class AppModule {}
```

`tests/fixtures/studio-kit/nest-recipes/apps/api/src/modules/status/status.module.ts`：

```ts
/** @file 服務狀態模組。 */
import { Module } from '@nestjs/common';

/** 提供服務狀態端點。 */
@Module({})
export class StatusModule {}
```

`tests/fixtures/studio-kit/nest-recipes/.studio/recipes/api-module/recipe.json`：

```json
{
  "schemaVersion": 1,
  "id": "api-module",
  "name": "NestJS API 模組",
  "description": "建立 controller、service、module 並註冊到 AppModule",
  "params": {
    "route": { "type": "string", "default": "{{name.kebab}}", "pattern": "^[a-z0-9-]+(?:/[a-z0-9-]+)*$", "description": "路由前綴" },
    "withTests": { "type": "boolean", "default": true, "description": "產生 service 單元測試" }
  },
  "files": [
    { "template": "controller.ts.tpl", "target": "apps/api/src/modules/{{name.kebab}}/{{name.kebab}}.controller.ts" },
    { "template": "service.ts.tpl", "target": "apps/api/src/modules/{{name.kebab}}/{{name.kebab}}.service.ts" },
    { "template": "module.ts.tpl", "target": "apps/api/src/modules/{{name.kebab}}/{{name.kebab}}.module.ts" },
    { "template": "service.test.ts.tpl", "target": "tests/{{name.kebab}}.service.test.ts", "when": "withTests" }
  ],
  "inserts": [
    { "target": "apps/api/src/app.module.ts", "marker": "studio:module-imports", "text": "import { {{name.pascal}}Module } from './modules/{{name.kebab}}/{{name.kebab}}.module';" },
    { "target": "apps/api/src/app.module.ts", "marker": "studio:module-list", "text": "{{name.pascal}}Module," }
  ],
  "next": ["若 {{name.pascal}} 需要資料表，請新增 migration"]
}
```

`controller.ts.tpl`：

```ts
/** @file 提供 {{name.kebab}} 的 HTTP 入口，只處理請求與回應。 */
import { Controller, Get, Inject } from '@nestjs/common';
import { {{name.pascal}}Service } from './{{name.kebab}}.service';

/** 把 /{{param.route}} 的請求交給業務層。 */
@Controller('{{param.route}}')
export class {{name.pascal}}Controller {
  constructor(@Inject({{name.pascal}}Service) private readonly service: {{name.pascal}}Service) {}

  /** 回傳功能狀態，供開發期間確認路由已註冊。 */
  @Get()
  status() {
    return this.service.status();
  }
}
```

`service.ts.tpl`：

```ts
/** @file {{name.kebab}} 的業務規則。 */
import { Injectable } from '@nestjs/common';

/** {{name.pascal}} 功能的業務邏輯。 */
@Injectable()
export class {{name.pascal}}Service {
  /** 回傳功能狀態。 */
  status() {
    return { feature: '{{name.kebab}}', ready: true };
  }
}
```

`module.ts.tpl`：

```ts
/** @file 組合 {{name.kebab}} 功能的 controller 與 service。 */
import { Module } from '@nestjs/common';
import { {{name.pascal}}Controller } from './{{name.kebab}}.controller';
import { {{name.pascal}}Service } from './{{name.kebab}}.service';

/** {{name.pascal}} 功能模組。 */
@Module({ controllers: [{{name.pascal}}Controller], providers: [{{name.pascal}}Service] })
export class {{name.pascal}}Module {}
```

`service.test.ts.tpl`：

```ts
/** @file 驗證 {{name.kebab}} 業務規則的回傳內容。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { {{name.pascal}}Service } from '../apps/api/src/modules/{{name.kebab}}/{{name.kebab}}.service';

test('{{name.kebab}} 回報可用狀態', () => {
  assert.deepEqual(new {{name.pascal}}Service().status(), { feature: '{{name.kebab}}', ready: true });
});
```

`tests/fixtures/studio-kit/nest-recipes/.studio/recipes/ui-component/recipe.json`：

```json
{
  "schemaVersion": 1,
  "id": "ui-component",
  "name": "共用 UI 元件",
  "description": "在 components/ui 建立可重用元件，頁面只傳入內容",
  "files": [
    { "template": "Component.tsx.tpl", "target": "apps/web/src/components/ui/{{name.pascal}}.tsx" }
  ],
  "next": ["把重複出現的 {{name.kebab}} 區塊改用 <{{name.pascal}}> 元件"]
}
```

`Component.tsx.tpl`：

```tsx
/** @file 共用介面元件 {{name.pascal}}；樣式集中在這裡，頁面只傳入內容。 */
import type { ReactNode } from 'react';

/** {{name.pascal}} 的輸入。 */
export interface {{name.pascal}}Props {
  /** 元件內容。 */
  children: ReactNode;
}

/** 顯示 {{name.kebab}} 區塊。 */
export default function {{name.pascal}}({ children }: {{name.pascal}}Props) {
  return <div className="{{name.kebab}}">{children}</div>;
}
```

- [ ] **Step 2: 擴充 ASP.NET 範例**

`tests/fixtures/studio-kit/aspnet-api/.studio/conventions.json`：在 `"version": "1.0.0",` 之後加入一行 `"variables": { "rootNamespace": "MyApp" },`。

`tests/fixtures/studio-kit/aspnet-api/src/Api/Program.cs` 改為：

```csharp
/// <summary>API 進入點。</summary>
using MyApp.Application;

var builder = WebApplication.CreateBuilder(args);
// studio:services
var app = builder.Build();
app.Run();
```

`tests/fixtures/studio-kit/aspnet-api/.studio/recipes/api-feature/recipe.json`：

```json
{
  "schemaVersion": 1,
  "id": "api-feature",
  "name": "ASP.NET Core API 功能",
  "description": "建立 Controller 與 Service，並在 Program.cs 註冊相依注入",
  "params": {
    "kind": { "type": "enum", "values": ["read", "crud"], "default": "read", "description": "crud 時另外產生輸入檢查類別" }
  },
  "files": [
    { "template": "Controller.cs.tpl", "target": "src/Api/Controllers/{{name.pascal}}Controller.cs" },
    { "template": "Service.cs.tpl", "target": "src/Application/{{name.pascal}}Service.cs" },
    { "template": "Validator.cs.tpl", "target": "src/Application/{{name.pascal}}Validator.cs", "when": "kind=crud" }
  ],
  "inserts": [
    { "target": "src/Api/Program.cs", "marker": "studio:services", "text": "builder.Services.AddScoped<{{project.rootNamespace}}.Application.{{name.pascal}}Service>();" }
  ]
}
```

`Controller.cs.tpl`：

```csharp
/// <summary>{{name.pascal}} API，只透過 service 取得資料。</summary>
using {{project.rootNamespace}}.Application;

namespace {{project.rootNamespace}}.Api.Controllers;

public class {{name.pascal}}Controller({{name.pascal}}Service service)
{
    public string Get() => service.Describe();
}
```

`Service.cs.tpl`：

```csharp
/// <summary>{{name.pascal}} 業務規則。</summary>
namespace {{project.rootNamespace}}.Application;

public class {{name.pascal}}Service
{
    public string Describe() => "{{name.kebab}}";
}
```

`Validator.cs.tpl`：

```csharp
/// <summary>{{name.pascal}} 新增與修改時的輸入檢查。</summary>
namespace {{project.rootNamespace}}.Application;

public class {{name.pascal}}Validator
{
    public bool IsValid(string value) => value.Length > 0;
}
```

- [ ] **Step 3: 在 `tests/studio-kit-fixtures.test.ts` 檔尾加入兩個測試**

（該檔已 import `spawnSync`、`readFileSync`、`cp`、`rm`、`join`、`buildStudio` 並有 `temp(prefix)` 函式；若缺 `existsSync` 請從 `node:fs` 補 import。）

```ts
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
```

- [ ] **Step 4: 執行測試**

Run: `node --import tsx --test tests/studio-kit-fixtures.test.ts`
Expected: 4 個測試 PASS（既有 2 個 + 新增 2 個）。既有 ASP.NET 測試仍只有 HealthCheck 的已核准例外。

- [ ] **Step 5: Commit**

```bash
git add tests/fixtures/studio-kit tests/studio-kit-fixtures.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 NestJS 與 ASP.NET Core 範例範本測試

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 10: 全面驗證

**Files:**
- 無新增；驗證發現問題時在對應任務的檔案修正。

- [ ] **Step 1: 執行 repo 規定的三項驗證**

Run: `npm run check && npm run build && npm test`
Expected: 三項都成功，`npm test` 0 失敗。

- [ ] **Step 2: 確認打包檔大小與獨立執行**

```bash
ls -l packages/studio-kit/dist/studio.mjs
SMOKE=$(mktemp -d) && cp -R tests/fixtures/studio-kit/nest-recipes/. "$SMOKE/" && mkdir -p "$SMOKE/.studio" && cp packages/studio-kit/dist/studio.mjs "$SMOKE/.studio/" && (cd "$SMOKE" && node .studio/studio.mjs lock && node .studio/studio.mjs new --list && node .studio/studio.mjs new api-module orders --yes; echo "exit=$?"); rm -rf "$SMOKE"
```

Expected: `studio.mjs` 小於 700 KiB；`new --list` 列出兩個範本；`new ... --yes` 結束碼 0。

- [ ] **Step 3: 確認工作區乾淨**

Run: `git status --short`
Expected: 沒有輸出。

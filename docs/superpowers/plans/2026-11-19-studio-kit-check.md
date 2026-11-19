# studio-kit 子專案 1：規範檢查引擎與 `studio check` 實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立 `packages/studio-kit`，打包成單檔 `studio.mjs`，在任何含 `.studio/conventions.json` 的專案以同一套規則檢查 TS/JS、C#、Python 專案，並以結束碼與 JSON 回報。

**Architecture:** 純函式引擎（`engine.ts` 串接 naming、text-rules、boundaries、lock、duplicate-ui）不碰檔案系統；CLI 外殼（`cli.ts`、`files.ts`、`commands.ts`）負責找根目錄、列檔、讀檔、git、外部指令與輸出。esbuild 把全部執行時依賴打包成 `dist/studio.mjs`，TypeScript 由使用者專案提供、不打包。

**Tech Stack:** Node.js 24、TypeScript 5.9（strict）、zod 4（zh-TW 錯誤訊息）、picomatch 4、esbuild 0.28、node:test + tsx。

**設計文件：** `docs/superpowers/specs/2026-11-19-studio-kit-check-design.md`

## Global Constraints

- 執行任何 node/npm 指令前先 `export PATH=~/.nvm/versions/node/v24.15.0/bin:$PATH`（系統預設 Node 20 會被 Astro 拒絕）。
- 每個檔案第一行 `/** @file <負責什麼、安全邊界> */`；每個 interface 欄位、state、匯出函式都有繁中 JSDoc，寫用途或原因。
- 函式參數超過一個時使用具名物件參數（`sort`、`map` 等內建回呼除外）。
- TypeScript `strict`，不用 `any`；外部輸入（conventions.json、lock.json、CLI 參數）在 `validation.ts` 或 `cli.ts` 的 `parseArgs` 驗證。
- 所有使用者訊息為繁體中文，不輸出環境變數、秘密或專案以外的絕對路徑。
- 工具除 `studio lock` 寫入 `.studio/lock.json` 外不寫任何檔案。
- 只需要 Node.js 24 以上；專案不會多出 `package.json` 或 `node_modules`。
- 結束碼：0 通過；1 有未核准問題或外部指令失敗、找不到、逾時；2 規範或 lock 設定錯誤、參數錯誤、Node 版本不足、工具內部例外。
- 本 repo 修改後須通過 `npm run check`、`npm run build`、`npm test`。
- 工作區已有大量與本計畫無關的未 commit 修改：開始前執行 `git switch -c feat/studio-kit-check`，每次 commit 只 `git add` 該任務列出的檔案，不可使用 `git add -A` 或 `git add .`。

## 與設計文件的差異（實作時的細化）

- `checkProject` 接收 `conventionsText` 與 `lockText` 原文並自行解析，取代設計文件簽章中的 `conventions`、`lock` 物件，讓設定錯誤也走同一條路徑；TypeScript 以 `loadTypeScript(directories)` 函式注入。
- 新增 `glob.ts`（picomatch 比對與快取）、`types.ts`（共用型別）、`version.ts`（工具版本）、`bin.ts`（打包進入點與 Node 版本檢查）。
- `CheckReport` 增加 `notes: string[]`，用來放「未使用 git」「找不到 typescript，已略過重複 UI 檢查」等說明。
- 「依賴檢查未支援的檔案數」只計算屬於某條 `boundaries.from` 分層、但副檔名不支援解析引用的檔案。
- 測試檔依模組拆分：validation、rules（命名與文字規則）、imports、boundaries、lock、duplicate-ui、engine、report、host（files 與 commands）、cli、fixtures。

---

## 檔案結構

| 檔案 | 責任 |
|---|---|
| `packages/studio-kit/package.json` | workspace 套件定義，scripts：`build`、`check` |
| `packages/studio-kit/tsconfig.json` | strict、Bundler 解析、只做型別檢查 |
| `packages/studio-kit/build.mjs` | esbuild 打包，匯出 `buildStudio({ outfile })` 供測試使用 |
| `packages/studio-kit/src/version.ts` | 工具版本（打包時注入） |
| `packages/studio-kit/src/types.ts` | `Finding`、`Skipped`、`ReadResult`、`TextOf`、`TypeScriptApi` |
| `packages/studio-kit/src/validation.ts` | conventions／lock 的 zod schema、`parseConventions`、`parseLock` |
| `packages/studio-kit/src/glob.ts` | `globMatcher` |
| `packages/studio-kit/src/naming.ts` | `checkNaming`、`nameStem`、`directoriesOf` |
| `packages/studio-kit/src/text-rules.ts` | `checkHeaders`、`checkContent` |
| `packages/studio-kit/src/imports.ts` | `languageOf`、`maskSource`、`extractImports` |
| `packages/studio-kit/src/boundaries.ts` | `layersOf`、`moduleMatches`、`resolveScriptPath`、`resolvePythonPath`、`checkBoundaries` |
| `packages/studio-kit/src/lock.ts` | `hashText`、`checkLock`、`checkFixed`、`createLock` |
| `packages/studio-kit/src/duplicate-ui.ts` | `findDuplicateUi`、`checkDuplicateUi` |
| `packages/studio-kit/src/engine.ts` | `checkProject`、`checkRequired`、`ruleOrder` |
| `packages/studio-kit/src/report.ts` | `buildReport`、`exitCodeOf`、`formatText`、`ruleLabels` |
| `packages/studio-kit/src/files.ts` | `findRoot`、`listFiles`、`createReader`、`changedFiles`、`typeScriptLoader` |
| `packages/studio-kit/src/commands.ts` | `runCommand`、`runCommands`、`tail` |
| `packages/studio-kit/src/cli.ts` | `parseArgs`、`main`、`helpText` |
| `packages/studio-kit/src/bin.ts` | Node 版本檢查後呼叫 `main` |
| `tests/fixtures/studio-kit/astro-nestjs/conventions.json` | 現有藍圖 rules 的轉寫 |
| `tests/fixtures/studio-kit/aspnet-api/**` | ASP.NET Core 範例專案（純文字 `.cs`） |

---

### Task 1: 建立套件骨架與規範 schema

**Files:**
- Create: `packages/studio-kit/package.json`
- Create: `packages/studio-kit/tsconfig.json`
- Create: `packages/studio-kit/src/version.ts`
- Create: `packages/studio-kit/src/types.ts`
- Create: `packages/studio-kit/src/validation.ts`
- Modify: `package.json`（`workspaces`）
- Modify: `AGENTS.md`（專案結構段落）
- Test: `tests/studio-kit-validation.test.ts`

**Interfaces:**
- Produces:
  - `ruleIds`、`type RuleId`、`namingStyles`、`type NamingStyle`
  - `interface ConfigError { path: string; message: string }`
  - `interface ParseResult<T> { value: T | null; errors: ConfigError[] }`
  - `parseConventions(text: string): ParseResult<Conventions>`
  - `parseLock(text: string): ParseResult<Lock>`（錯誤路徑以 `lock.json:` 開頭）
  - 型別 `Conventions`、`Layer`、`Boundary`、`NamingRule`、`HeaderRule`、`ContentRule`、`Command`、`DuplicateUiAdapter`、`Lock`
  - `types.ts`：`Finding`、`Skipped`、`ReadResult`、`TextOf`、`TypeScriptApi`
  - `version.ts`：`toolVersion: string`

- [ ] **Step 1: 建立分支與套件設定**

```bash
git switch -c feat/studio-kit-check
```

`packages/studio-kit/package.json`：

```json
{
  "name": "@workspace/studio-kit",
  "private": true,
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "build": "node build.mjs",
    "check": "tsc --noEmit -p tsconfig.json"
  },
  "dependencies": {
    "picomatch": "^4.0.3",
    "zod": "^4.6.7"
  },
  "devDependencies": {
    "@types/picomatch": "^4.0.3",
    "esbuild": "^0.28.2"
  }
}
```

`packages/studio-kit/tsconfig.json`：

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "types": ["node"]
  },
  "include": ["src/**/*.ts"]
}
```

根目錄 `package.json` 的 `workspaces` 改為：

```json
  "workspaces": [
    "apps/*",
    "packages/*"
  ],
```

`AGENTS.md` 專案結構區塊，在 `apps/` 三行之後、`scripts/` 之前加入：

```text
packages/
  studio-kit/ 專案規範檢查工具（studio check），打包成單檔 studio.mjs 放進各專案 .studio/
```

並把下一段的 `npm workspaces（\`apps/*\`）` 改為 `npm workspaces（\`apps/*\`、\`packages/*\`）`。

Run: `npm install`
Expected: 安裝成功，`package-lock.json` 出現 `packages/studio-kit`。

- [ ] **Step 2: 寫共用型別與版本**

`packages/studio-kit/src/version.ts`：

```ts
/** @file 提供 studio 工具版本；打包時由 esbuild 注入，直接以原始碼執行（測試）時使用開發版本號。 */
declare const STUDIO_VERSION: string | undefined;

/** 工具版本，寫入 lock.json 與輸出標題，讓使用者知道結果由哪一版工具產生。 */
export const toolVersion: string = typeof STUDIO_VERSION === 'string' ? STUDIO_VERSION : '0.0.0-dev';
```

`packages/studio-kit/src/types.ts`：

```ts
/** @file 引擎各規則共用的型別；不含執行邏輯。 */
import type { RuleId } from './validation';

/** 一筆規範問題；有 exception 時代表已核准，不影響結束碼。 */
export interface Finding {
  /** 觸發的規則，用於排序、例外比對與輸出標籤。 */ rule: RuleId;
  /** 專案相對 POSIX 路徑。 */ path: string;
  /** 問題所在行，整份檔案或路徑層級的問題省略。 */ line?: number;
  /** 給 AI 與開發者看的修正說明。 */ message: string;
  /** 依賴邊界問題的來源分層，方便判斷是哪條限制。 */ layer?: string;
  /** 對應的核准例外。 */ exception?: { reason: string; approvedBy: string };
}

/** 無法檢查的檔案，列出原因但不算失敗。 */
export interface Skipped {
  /** 專案相對路徑。 */ path: string;
  /** 略過原因，例如符號連結或超過 1 MiB。 */ reason: string;
}

/** 讀檔結果：成功回傳文字，無法檢查時回傳略過原因。 */
export type ReadResult = { text: string } | { skip: string };

/** 取得已讀入的檔案文字；無法讀取時回傳 undefined，原因由引擎記入略過清單。 */
export type TextOf = (path: string) => string | undefined;

/** 從使用者專案載入的 TypeScript 模組型別；工具本身不打包 TypeScript。 */
export type TypeScriptApi = typeof import('typescript');
```

- [ ] **Step 3: 寫失敗的驗證測試**

`tests/studio-kit-validation.test.ts`：

```ts
/** @file 驗證 conventions.json 與 lock.json 的解析：合法範例補上預設值，常見錯誤一次列出並附 JSON 路徑。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConventions, parseLock } from '../packages/studio-kit/src/validation';

/** 最小合法規範，各測試在此基礎上加入錯誤。 */
const base = { schemaVersion: 1, name: 'demo', version: '1.0.0' };
/** 以 JSON 字串解析，模擬讀取 conventions.json。 @param value 規範內容。 @returns 解析結果。 */
const parse = (value: unknown) => parseConventions(JSON.stringify(value));

test('最小規範補上預設值', () => {
  const { value, errors } = parse(base);
  assert.deepEqual(errors, []);
  assert.deepEqual(value?.layers, {});
  assert.deepEqual(value?.required, { files: [], directories: [] });
  assert.deepEqual(value?.adapters, {});
  assert.deepEqual(value?.exceptions, []);
});

test('分層 include 可寫字串或陣列，一律轉成陣列；命名規則補上 target 與 stem 預設值', () => {
  const { value } = parse({
    ...base,
    layers: { web: { include: 'web/**', description: '前端' }, api: { include: ['api/**', 'shared/**'], description: '後端' } },
    naming: [{ include: 'src/**', style: 'kebab-case' }],
  });
  assert.deepEqual(value?.layers.web.include, ['web/**']);
  assert.deepEqual(value?.layers.api.include, ['api/**', 'shared/**']);
  assert.equal(value?.naming[0].target, 'file');
  assert.equal(value?.naming[0].stem, 'first-dot');
});

test('多個錯誤一次列出並附 JSON 路徑', () => {
  const { value, errors } = parse({
    ...base,
    naming: [{ include: 'src/**', style: 'kebab-case' }, { include: 'src/**', pattern: '(' }, { include: 'src/**' }],
    headers: [{ include: '../outside/**', pattern: '^a', message: '檔頭' }],
  });
  assert.equal(value, null);
  const paths = errors.map(error => error.path);
  assert.ok(paths.includes('naming[1].pattern'), paths.join());
  assert.ok(paths.includes('naming[2].style'), paths.join());
  assert.ok(paths.includes('headers[0].include'), paths.join());
});

test('缺少必要欄位與未知欄位都會回報', () => {
  const missing = parse({ schemaVersion: 1 }).errors.map(error => error.path);
  assert.ok(missing.includes('name') && missing.includes('version'), missing.join());
  const unknown = parse({ ...base, nmaing: [] }).errors;
  assert.ok(unknown.some(error => error.path === '(根)' && error.message.includes('nmaing')));
});

test('boundaries 引用未定義的分層、指令代號重複都是設定錯誤', () => {
  const { errors } = parse({
    ...base,
    layers: { web: { include: 'web/**', description: '前端' } },
    boundaries: [{ from: 'web', forbid: ['db'], message: '不可直接存取資料庫' }],
    commands: [{ id: 'build', name: '建置', run: 'npm run build' }, { id: 'build', name: '再建置', run: 'npm run build' }],
  });
  assert.deepEqual(errors.map(error => error.path), ['boundaries[0].forbid[0]', 'commands[1].id']);
});

test('未知的 schemaVersion 提示需要較新版工具；JSON 格式錯誤指向根節點', () => {
  const [version] = parse({ ...base, schemaVersion: 2 }).errors;
  assert.equal(version.path, 'schemaVersion');
  assert.match(version.message, /較新版 studio/);
  assert.deepEqual(parseConventions('{').errors, [{ path: '(根)', message: 'conventions.json 不是合法的 JSON' }]);
});

test('例外不可套用在 lock，也不接受 glob 路徑', () => {
  const { errors } = parse({
    ...base,
    exceptions: [
      { rule: 'lock', path: '.studio/conventions.json', reason: '暫時調整規範', approvedBy: '工程主管' },
      { rule: 'naming', path: 'src/*.ts', reason: '沿用既有命名', approvedBy: '工程主管' },
    ],
  });
  assert.deepEqual(errors.map(error => error.path), ['exceptions[0].rule', 'exceptions[1].path']);
});

test('lock.json 合法時解析成功，格式錯誤時路徑以 lock.json 開頭', () => {
  const hash = 'a'.repeat(64);
  const { value, errors } = parseLock(JSON.stringify({ schemaVersion: 1, tool: '1.0.0', lockedAt: '2026-11-19T00:00:00.000Z', conventions: hash, fixed: { '.editorconfig': hash } }));
  assert.deepEqual(errors, []);
  assert.equal(value?.fixed['.editorconfig'], hash);
  const broken = parseLock(JSON.stringify({ schemaVersion: 1 }));
  assert.equal(broken.value, null);
  assert.ok(broken.errors.every(error => error.path.startsWith('lock.json:')));
});
```

- [ ] **Step 4: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-validation.test.ts`
Expected: FAIL，錯誤為找不到 `../packages/studio-kit/src/validation`。

- [ ] **Step 5: 實作 `validation.ts`**

`packages/studio-kit/src/validation.ts`：

```ts
/** @file conventions.json 與 lock.json 的 zod schema 及解析；所有外部設定都在這裡驗證，錯誤訊息附 JSON 路徑且不含檔案系統路徑。 */
import { z } from 'zod';

/** 引擎支援的規則代號，例外與輸出都使用這些值。 */
export const ruleIds = ['required', 'naming', 'headers', 'content', 'boundaries', 'fixed', 'lock', 'tsx-duplicate-ui'] as const;
/** 單一規則代號。 */
export type RuleId = (typeof ruleIds)[number];
/** 命名規則可選的風格。 */
export const namingStyles = ['kebab-case', 'PascalCase', 'camelCase', 'snake_case'] as const;
/** 單一命名風格。 */
export type NamingStyle = (typeof namingStyles)[number];

/** 規範或 lock 的設定錯誤，讓 AI 依路徑修正設定。 */
export interface ConfigError {
  /** JSON 路徑，例如 naming[1].pattern；整份文件的問題為「(根)」。 */ path: string;
  /** 使用者看得懂的錯誤說明。 */ message: string;
}

/** 解析結果：成功時 value 有值且 errors 為空。 */
export interface ParseResult<T> {
  /** 驗證通過的設定；有任何錯誤時為 null。 */ value: T | null;
  /** 全部設定錯誤，一次列出方便一次修正。 */ errors: ConfigError[];
}

/** zod 內建訊息改用繁體中文，只套用在本工具的解析，不影響其他程式的 zod 設定。 */
const zhTW = z.locales.zhTW();

/** 判斷是否為專案內的 POSIX 相對路徑或 glob；拒絕絕對路徑、反斜線與 ..，避免檢查跑出專案。 @param value 路徑或 glob。 @returns 是否合法。 */
function isProjectPath(value: string) {
  return !value.startsWith('/') && !/^[A-Za-z]:/.test(value) && !value.includes('\\') && !value.split('/').includes('..');
}

/** 判斷字串能否建立正規式；載入時就回報，避免檢查途中才失敗。 @param value 正規式原文。 @returns 是否合法。 */
function isRegex(value: string) {
  try {
    new RegExp(value);
    return true;
  } catch {
    return false;
  }
}

const slug = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, { error: '須為小寫英數字與連字號，例如 api-controllers' });
const projectPath = z.string().min(1).max(512).refine(isProjectPath, { error: '須為專案內的相對路徑，使用 / 分隔且不可含 ..' });
const regex = z.string().min(1).max(512).refine(isRegex, { error: '不是合法的正規式' });
const message = z.string().min(1).max(240);
/** 單一 glob 或 glob 陣列，解析後一律為陣列。 */
const globList = z.union([projectPath, z.array(projectPath).min(1).max(32)]).transform(value => (Array.isArray(value) ? value : [value]));

const layerSchema = z.strictObject({
  include: globList,
  modules: z.array(z.string().min(1).max(200)).max(32).optional(),
  description: message,
});

const boundarySchema = z.strictObject({
  from: slug,
  forbid: z.array(slug).min(1).max(32),
  message,
});

const namingSchema = z
  .strictObject({
    include: projectPath,
    target: z.enum(['file', 'directory']).default('file'),
    style: z.enum(namingStyles).optional(),
    pattern: regex.optional(),
    stem: z.enum(['first-dot', 'full']).default('first-dot'),
    message: message.optional(),
  })
  .refine(rule => rule.style !== undefined || rule.pattern !== undefined, { error: 'style 與 pattern 至少要設定一個', path: ['style'] });

const headerSchema = z.strictObject({ include: projectPath, pattern: regex, message });

const contentSchema = z.strictObject({ include: projectPath, forbid: regex, flags: z.literal('i').optional(), message });

const commandSchema = z.strictObject({
  id: slug,
  name: z.string().min(1).max(80),
  run: z.string().min(1).max(2000),
  cwd: projectPath.optional(),
  timeoutSeconds: z.number().int().min(1).max(3600).default(600),
  changed: z.boolean().default(false),
});

const duplicateUiSchema = z.strictObject({
  include: z.array(projectPath).min(1).max(32),
  minRepeats: z.number().int().min(2).max(10).default(3),
});

const exceptionSchema = z.strictObject({
  rule: z.enum(ruleIds).refine(rule => rule !== 'lock', { error: '規範檔修改只能由負責人重新執行 studio lock，不能以例外略過' }),
  path: projectPath.refine(path => !/[*?[\]{}]/.test(path), { error: '例外須指定完整路徑，不接受 glob' }),
  reason: z.string().min(5).max(240),
  approvedBy: z.string().min(1).max(80),
});

/** conventions.json 的完整格式；欄位語意見設計文件第 2 節。 */
export const conventionsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  name: slug,
  version: z.string().regex(/^\d+\.\d+\.\d+$/, { error: '版本須為 X.Y.Z' }),
  description: z.string().max(240).optional(),
  ignore: z.array(projectPath).max(64).default([]),
  layers: z.record(slug, layerSchema).default({}),
  boundaries: z.array(boundarySchema).max(64).default([]),
  required: z
    .strictObject({ files: z.array(projectPath).max(256).default([]), directories: z.array(projectPath).max(256).default([]) })
    .default({ files: [], directories: [] }),
  naming: z.array(namingSchema).max(64).default([]),
  headers: z.array(headerSchema).max(64).default([]),
  content: z.array(contentSchema).max(128).default([]),
  fixed: z.array(projectPath).max(64).default([]),
  commands: z.array(commandSchema).max(32).default([]),
  adapters: z.strictObject({ 'tsx-duplicate-ui': duplicateUiSchema.optional() }).default({}),
  exceptions: z.array(exceptionSchema).max(256).default([]),
});

const sha256 = z.string().regex(/^[a-f0-9]{64}$/, { error: '須為 sha256 十六進位字串' });

/** .studio/lock.json 的格式。 */
export const lockSchema = z.strictObject({
  schemaVersion: z.literal(1),
  tool: z.string().min(1).max(40),
  lockedAt: z.iso.datetime(),
  conventions: sha256,
  fixed: z.record(projectPath, sha256).default({}),
});

/** 驗證後的規範。 */
export type Conventions = z.output<typeof conventionsSchema>;
/** 具名分層。 */
export type Layer = Conventions['layers'][string];
/** 分層依賴限制。 */
export type Boundary = Conventions['boundaries'][number];
/** 命名規則。 */
export type NamingRule = Conventions['naming'][number];
/** 檔頭規則。 */
export type HeaderRule = Conventions['headers'][number];
/** 禁止寫法規則。 */
export type ContentRule = Conventions['content'][number];
/** 外部檢查指令。 */
export type Command = Conventions['commands'][number];
/** 重複 UI 選配檢查設定。 */
export type DuplicateUiAdapter = NonNullable<Conventions['adapters']['tsx-duplicate-ui']>;
/** 驗證後的 lock。 */
export type Lock = z.output<typeof lockSchema>;

/** 把 zod 的路徑陣列轉成 naming[1].pattern 形式。 @param path zod issue 路徑。 @returns 可讀的 JSON 路徑。 */
export function formatPath(path: ReadonlyArray<PropertyKey>): string {
  const text = path.map((key, index) => (typeof key === 'number' ? `[${key}]` : `${index ? '.' : ''}${String(key)}`)).join('');
  return text || '(根)';
}

/** 判斷值是否為一般物件，用於預先檢查 schemaVersion。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 檢查 zod 無法單欄表達的關聯：分層引用與指令代號唯一。 @param conventions 已通過 schema 的規範。 @returns 設定錯誤。 */
function crossCheck(conventions: Conventions): ConfigError[] {
  const errors: ConfigError[] = [];
  const layers = new Set(Object.keys(conventions.layers));
  conventions.boundaries.forEach((boundary, index) => {
    if (!layers.has(boundary.from)) errors.push({ path: `boundaries[${index}].from`, message: `未定義的分層 ${boundary.from}` });
    boundary.forbid.forEach((layer, inner) => {
      if (!layers.has(layer)) errors.push({ path: `boundaries[${index}].forbid[${inner}]`, message: `未定義的分層 ${layer}` });
    });
  });
  const ids = new Set<string>();
  conventions.commands.forEach((command, index) => {
    if (ids.has(command.id)) errors.push({ path: `commands[${index}].id`, message: `指令代號 ${command.id} 重複` });
    ids.add(command.id);
  });
  return errors;
}

/** 解析並驗證 conventions.json 原文；任何錯誤都回傳 value: null 與全部錯誤。 @param text 檔案原文。 @returns 解析結果。 */
export function parseConventions(text: string): ParseResult<Conventions> {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { value: null, errors: [{ path: '(根)', message: 'conventions.json 不是合法的 JSON' }] };
  }
  if (isRecord(value) && typeof value.schemaVersion === 'number' && value.schemaVersion !== 1) {
    return { value: null, errors: [{ path: 'schemaVersion', message: `此規範需要較新版 studio（schemaVersion ${value.schemaVersion}）` }] };
  }
  const parsed = conventionsSchema.safeParse(value, { error: zhTW.localeError });
  if (!parsed.success) return { value: null, errors: parsed.error.issues.map(issue => ({ path: formatPath(issue.path), message: issue.message })) };
  const errors = crossCheck(parsed.data);
  return errors.length ? { value: null, errors } : { value: parsed.data, errors: [] };
}

/** 解析並驗證 lock.json 原文；錯誤路徑加上 lock.json: 前綴，與規範錯誤區分。 @param text 檔案原文。 @returns 解析結果。 */
export function parseLock(text: string): ParseResult<Lock> {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { value: null, errors: [{ path: 'lock.json:(根)', message: 'lock.json 不是合法的 JSON，請由負責人重新執行 studio lock' }] };
  }
  const parsed = lockSchema.safeParse(value, { error: zhTW.localeError });
  if (!parsed.success) return { value: null, errors: parsed.error.issues.map(issue => ({ path: `lock.json:${formatPath(issue.path)}`, message: issue.message })) };
  return { value: parsed.data, errors: [] };
}
```

- [ ] **Step 6: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-validation.test.ts && npm run check -w @workspace/studio-kit`
Expected: 8 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json AGENTS.md packages/studio-kit/package.json packages/studio-kit/tsconfig.json packages/studio-kit/src/version.ts packages/studio-kit/src/types.ts packages/studio-kit/src/validation.ts tests/studio-kit-validation.test.ts
git commit -m "$(cat <<'EOF'
新增 studio-kit 套件與規範格式驗證

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: 命名、檔頭與禁止寫法規則

**Files:**
- Create: `packages/studio-kit/src/glob.ts`
- Create: `packages/studio-kit/src/naming.ts`
- Create: `packages/studio-kit/src/text-rules.ts`
- Test: `tests/studio-kit-rules.test.ts`

**Interfaces:**
- Consumes: `NamingRule`、`NamingStyle`、`HeaderRule`、`ContentRule`（validation.ts）；`Finding`、`TextOf`（types.ts）
- Produces:
  - `globMatcher(patterns: string | readonly string[]): (path: string) => boolean`
  - `namingPatterns: Record<NamingStyle, RegExp>`
  - `nameStem({ name, stem }: { name: string; stem: NamingRule['stem'] }): string | null`
  - `directoriesOf(files: readonly string[]): string[]`
  - `checkNaming({ rules, files }: { rules: readonly NamingRule[]; files: readonly string[] }): Finding[]`
  - `checkHeaders({ rules, files, text }: { rules: readonly HeaderRule[]; files: readonly string[]; text: TextOf }): Finding[]`
  - `checkContent({ rules, files, text }: { rules: readonly ContentRule[]; files: readonly string[]; text: TextOf }): Finding[]`
  - `maxContentFindings = 20`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-rules.test.ts`：

```ts
/** @file 驗證命名、檔頭與禁止寫法規則：多條規則同時套用、資料夾命名、檔名主體取法、BOM 與每檔筆數上限。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNaming, directoriesOf, nameStem } from '../packages/studio-kit/src/naming';
import { checkContent, checkHeaders } from '../packages/studio-kit/src/text-rules';
import type { NamingRule } from '../packages/studio-kit/src/validation';

/** 補齊命名規則預設值，測試只寫關心的欄位。 @param rule 部分規則。 @returns 完整規則。 */
const naming = (rule: Partial<NamingRule> & { include: string }): NamingRule => ({ target: 'file', stem: 'first-dot', ...rule });
/** 以記憶體檔案提供文字。 @param files 路徑與內容。 @returns TextOf 函式。 */
const textOf = (files: Record<string, string>) => (path: string) => files[path];

test('檔名主體預設取第一個點之前，full 取去掉最後副檔名，點開頭的檔案不檢查', () => {
  assert.equal(nameStem({ name: 'status.controller.ts', stem: 'first-dot' }), 'status');
  assert.equal(nameStem({ name: 'v1.2-notes.md', stem: 'full' }), 'v1.2-notes');
  assert.equal(nameStem({ name: '.editorconfig', stem: 'first-dot' }), null);
});

test('一個檔案符合多條命名規則時每條都要符合，自訂訊息優先', () => {
  const findings = checkNaming({
    rules: [
      naming({ include: 'src/**/*.ts', style: 'kebab-case' }),
      naming({ include: 'src/**/*.controller.ts', pattern: '^[a-z-]+$', message: 'Controller 檔名須為小寫' }),
    ],
    files: ['src/order-list.ts', 'src/OrderList.ts', 'src/Bad.controller.ts', 'src/.hidden.ts'],
  });
  assert.deepEqual(findings.map(finding => `${finding.path}|${finding.message}`), [
    'src/OrderList.ts|檔名「OrderList」須使用 kebab-case',
    'src/Bad.controller.ts|檔名「Bad」須使用 kebab-case',
    'src/Bad.controller.ts|Controller 檔名須為小寫',
  ]);
});

test('stem 設為 full 時以完整主體比對', () => {
  const findings = checkNaming({ rules: [naming({ include: 'docs/*.md', style: 'kebab-case', stem: 'full' })], files: ['docs/v1.2-notes.md', 'docs/guide.md'] });
  assert.deepEqual(findings.map(finding => finding.path), ['docs/v1.2-notes.md']);
});

test('資料夾命名以檔案的上層資料夾比對', () => {
  assert.deepEqual(directoriesOf(['src/orders/a.ts', 'src/UserProfile/b.ts', 'README.md']), ['src', 'src/UserProfile', 'src/orders']);
  const findings = checkNaming({
    rules: [naming({ include: 'src/**', target: 'directory', style: 'kebab-case' })],
    files: ['src/orders/a.ts', 'src/UserProfile/b.ts'],
  });
  assert.deepEqual(findings.map(finding => [finding.path, finding.message]), [['src/UserProfile', '資料夾名稱「UserProfile」須使用 kebab-case']]);
});

test('檔頭去掉 BOM 後比對開頭', () => {
  const files = { 'a.ts': '﻿/** @file 甲。 */\n', 'b.ts': 'const value = 1;\n', 'c.md': '# 不檢查\n' };
  const findings = checkHeaders({ rules: [{ include: '*.ts', pattern: '^/\\*\\* @file ', message: '第一行須有 @file 文件註解' }], files: Object.keys(files), text: textOf(files) });
  assert.deepEqual(findings, [{ rule: 'headers', path: 'b.ts', line: 1, message: '第一行須有 @file 文件註解' }]);
});

test('禁止寫法逐行比對，支援 i 旗標，同檔同規則最多 20 筆', () => {
  const files = { 'a.ts': Array.from({ length: 25 }, () => 'CONSOLE.LOG(1);').join('\n'), 'b.ts': 'logger.info(1);\r\nconsole.log(2);\r\n' };
  const findings = checkContent({ rules: [{ include: '*.ts', forbid: 'console\\.log', flags: 'i', message: '請改用 logger' }], files: Object.keys(files), text: textOf(files) });
  assert.equal(findings.filter(finding => finding.path === 'a.ts').length, 20);
  assert.deepEqual(findings.find(finding => finding.path === 'b.ts'), { rule: 'content', path: 'b.ts', line: 2, message: '請改用 logger' });
});

test('讀不到的檔案不產生檔頭或內容問題', () => {
  const rules = [{ include: '*.ts', pattern: '^x', message: '檔頭' }];
  assert.deepEqual(checkHeaders({ rules, files: ['a.ts'], text: () => undefined }), []);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-rules.test.ts`
Expected: FAIL，找不到 `naming` 模組。

- [ ] **Step 3: 實作 `glob.ts`、`naming.ts`、`text-rules.ts`**

`packages/studio-kit/src/glob.ts`：

```ts
/** @file 以 picomatch 比對專案相對路徑；集中設定 dot 選項並快取已編譯的樣式，讓 .github 等隱藏資料夾也受規則約束。 */
import picomatch from 'picomatch';

/** 已編譯的 glob，同一份規範會重複比對上千個檔案。 */
const cache = new Map<string, (path: string) => boolean>();

/** 建立比對函式；任一樣式符合即為 true，空清單永遠不符合。 @param patterns 單一或多個 glob。 @returns 比對函式。 */
export function globMatcher(patterns: string | readonly string[]): (path: string) => boolean {
  const list = typeof patterns === 'string' ? [patterns] : patterns;
  const matchers = list.map(pattern => {
    let matcher = cache.get(pattern);
    if (!matcher) {
      matcher = picomatch(pattern, { dot: true });
      cache.set(pattern, matcher);
    }
    return matcher;
  });
  return path => matchers.some(matcher => matcher(path));
}
```

`packages/studio-kit/src/naming.ts`：

```ts
/** @file 檔名與資料夾名稱規則；純函式，只看路徑字串，不讀檔。 */
import { posix } from 'node:path';
import { globMatcher } from './glob';
import type { Finding } from './types';
import type { NamingRule, NamingStyle } from './validation';

/** 各命名風格的正規式，與設計文件第 2 節定義一致。 */
export const namingPatterns: Record<NamingStyle, RegExp> = {
  'kebab-case': /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
  PascalCase: /^[A-Z][A-Za-z0-9]*$/,
  camelCase: /^[a-z][A-Za-z0-9]*$/,
  snake_case: /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/,
};

/** 取出要檢查的檔名主體；以 . 開頭的檔名（.editorconfig 等）屬工具設定，不檢查，回傳 null。 @param input 檔名與取法。 @returns 主體或 null。 */
export function nameStem({ name, stem }: { name: string; stem: NamingRule['stem'] }): string | null {
  if (name.startsWith('.')) return null;
  if (stem === 'full') {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(0, dot) : name;
  }
  return name.split('.')[0];
}

/** 列出所有檔案的上層資料夾（不含專案根目錄），供資料夾命名與必要資料夾檢查使用。 @param files 專案相對路徑。 @returns 排序後的資料夾路徑。 */
export function directoriesOf(files: readonly string[]): string[] {
  const directories = new Set<string>();
  for (const file of files) {
    let directory = posix.dirname(file);
    while (directory !== '.' && !directories.has(directory)) {
      directories.add(directory);
      directory = posix.dirname(directory);
    }
  }
  return [...directories].sort();
}

/** 檢查每條命名規則；同一路徑符合多條規則時逐條回報。 @param input 規則與要檢查的檔案。 @returns 命名問題。 */
export function checkNaming({ rules, files }: { rules: readonly NamingRule[]; files: readonly string[] }): Finding[] {
  const findings: Finding[] = [];
  const directories = directoriesOf(files);
  for (const rule of rules) {
    const matches = globMatcher(rule.include);
    const isDirectory = rule.target === 'directory';
    for (const path of isDirectory ? directories : files) {
      if (!matches(path)) continue;
      const name = posix.basename(path);
      const subject = isDirectory ? (name.startsWith('.') ? null : name) : nameStem({ name, stem: rule.stem });
      if (subject === null) continue;
      const styleOk = !rule.style || namingPatterns[rule.style].test(subject);
      const patternOk = !rule.pattern || new RegExp(rule.pattern).test(subject);
      if (styleOk && patternOk) continue;
      const expected = [rule.style, rule.pattern && `/${rule.pattern}/`].filter(Boolean).join(' 且符合 ');
      findings.push({ rule: 'naming', path, message: rule.message ?? `${isDirectory ? '資料夾名稱' : '檔名'}「${subject}」須使用 ${expected}` });
    }
  }
  return findings;
}
```

`packages/studio-kit/src/text-rules.ts`：

```ts
/** @file 檔頭格式與禁止寫法；純函式，只比對呼叫端提供的檔案文字。 */
import { globMatcher } from './glob';
import type { Finding, TextOf } from './types';
import type { ContentRule, HeaderRule } from './validation';

/** 同一檔案同一條禁止寫法最多回報的筆數，避免大量重複訊息淹沒輸出。 */
export const maxContentFindings = 20;

/** 去掉 UTF-8 BOM 後以不含 m 旗標的正規式比對檔案開頭。 @param input 規則、檔案與讀檔函式。 @returns 檔頭問題。 */
export function checkHeaders({ rules, files, text }: { rules: readonly HeaderRule[]; files: readonly string[]; text: TextOf }): Finding[] {
  const findings: Finding[] = [];
  for (const rule of rules) {
    const matches = globMatcher(rule.include);
    const pattern = new RegExp(rule.pattern);
    for (const path of files) {
      if (!matches(path)) continue;
      const source = text(path);
      if (source === undefined) continue;
      if (!pattern.test(source.replace(/^﻿/, ''))) findings.push({ rule: 'headers', path, line: 1, message: rule.message });
    }
  }
  return findings;
}

/** 逐行比對禁止寫法，每個符合的行回報一筆。 @param input 規則、檔案與讀檔函式。 @returns 禁止寫法問題。 */
export function checkContent({ rules, files, text }: { rules: readonly ContentRule[]; files: readonly string[]; text: TextOf }): Finding[] {
  const findings: Finding[] = [];
  for (const rule of rules) {
    const matches = globMatcher(rule.include);
    const pattern = new RegExp(rule.forbid, rule.flags ?? '');
    for (const path of files) {
      if (!matches(path)) continue;
      const source = text(path);
      if (source === undefined) continue;
      const lines = source.split(/\r?\n/);
      let count = 0;
      for (let index = 0; index < lines.length && count < maxContentFindings; index++) {
        if (!pattern.test(lines[index])) continue;
        findings.push({ rule: 'content', path, line: index + 1, message: rule.message });
        count++;
      }
    }
  }
  return findings;
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-rules.test.ts && npm run check -w @workspace/studio-kit`
Expected: 7 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/glob.ts packages/studio-kit/src/naming.ts packages/studio-kit/src/text-rules.ts tests/studio-kit-rules.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入命名、檔頭與禁止寫法規則

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: 跨語言引用擷取

**Files:**
- Create: `packages/studio-kit/src/imports.ts`
- Test: `tests/studio-kit-imports.test.ts`

**Interfaces:**
- Produces:
  - `type ImportLanguage = 'script' | 'csharp' | 'python'`
  - `interface ImportRef { specifier: string; line: number; kind: 'path' | 'module' }`
  - `languageOf(path: string): ImportLanguage | null`
  - `maskSource({ text, language }: { text: string; language: ImportLanguage }): string`
  - `extractImports({ path, text }: { path: string; text: string }): ImportRef[] | null`（不支援的副檔名回傳 null；結果依行數、名稱排序）

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-imports.test.ts`：

```ts
/** @file 驗證 TS/JS、C#、Python 的引用擷取：各種語法、註解與字串中的假引用、相對與模組引用的分類。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractImports, languageOf, maskSource } from '../packages/studio-kit/src/imports';

/** 把擷取結果轉成 [名稱, 行數, 種類] 方便比對。 @param input 路徑與原文。 @returns 簡化結果。 */
const refs = (input: { path: string; text: string }) => extractImports(input)?.map(ref => [ref.specifier, ref.line, ref.kind]);

test('依副檔名判斷語言，不支援的回傳 null', () => {
  assert.equal(languageOf('src/a.tsx'), 'script');
  assert.equal(languageOf('src/a.cjs'), 'script');
  assert.equal(languageOf('src/A.cs'), 'csharp');
  assert.equal(languageOf('app/a.py'), 'python');
  assert.equal(languageOf('src/App.vue'), null);
  assert.equal(extractImports({ path: 'src/App.vue', text: "import a from './a'" }), null);
});

test('遮蔽註解時保留換行與字元位置', () => {
  const text = 'a // 註解\n/* x\ny */b';
  const masked = maskSource({ text, language: 'script' });
  assert.equal(masked.length, text.length);
  assert.equal(masked.split('\n').length, 3);
  assert.ok(!masked.includes('註解') && masked.endsWith('b'));
});

test('TS/JS 擷取 import、export from、動態 import 與 require，忽略註解，字串中的 // 不當成註解', () => {
  const text = [
    "import a from './a';",
    "import type { B } from '../b';",
    'import {',
    '  c,',
    "} from '@app/c';",
    "import './side.css';",
    "export * from './d';",
    "export { e } from './e';",
    "const f = await import('./f');",
    "const g = require('g');",
    "// import h from './h';",
    "/* import i from './i'; */",
    "const url = 'http://example.com'; import j from './j';",
  ].join('\n');
  assert.deepEqual(refs({ path: 'src/x.ts', text }), [
    ['./a', 1, 'path'], ['../b', 2, 'path'], ['@app/c', 3, 'module'], ['./side.css', 6, 'path'],
    ['./d', 7, 'path'], ['./e', 8, 'path'], ['./f', 9, 'path'], ['g', 10, 'module'], ['./j', 13, 'path'],
  ]);
});

test('C# 擷取各種 using，忽略註解、逐字字串與 using 宣告', () => {
  const text = [
    'using System;',
    'global using MyApp.Shared;',
    'using static MyApp.Infrastructure.Db;',
    'using Data = MyApp.Infrastructure.Data;',
    '// using MyApp.Fake;',
    '/* using MyApp.Fake2; */',
    'var sql = @"',
    'using MyApp.Fake3;',
    '";',
    'using var stream = Open();',
  ].join('\n');
  assert.deepEqual(refs({ path: 'src/A.cs', text }), [
    ['System', 1, 'module'], ['MyApp.Shared', 2, 'module'], ['MyApp.Infrastructure.Db', 3, 'module'], ['MyApp.Infrastructure.Data', 4, 'module'],
  ]);
});

test('Python 擷取 import 與 from，相對引用標為 path，忽略註解與三引號字串', () => {
  const text = [
    'import os, sys as system',
    'import app.services.orders',
    'from app.repositories import db',
    'from .models import Order',
    'from .. import config, utils',
    '# import fake',
    '"""',
    'import fake_doc',
    '"""',
  ].join('\n');
  assert.deepEqual(refs({ path: 'app/views/orders.py', text }), [
    ['os', 1, 'module'], ['sys', 1, 'module'], ['app.services.orders', 2, 'module'], ['app.repositories', 3, 'module'],
    ['.models', 4, 'path'], ['..config', 5, 'path'], ['..utils', 5, 'path'],
  ]);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-imports.test.ts`
Expected: FAIL，找不到 `imports` 模組。

- [ ] **Step 3: 實作 `imports.ts`**

`packages/studio-kit/src/imports.ts`：

```ts
/** @file 以輕量文字解析擷取 TS/JS、C#、Python 的引用；先遮蔽註解再比對語法，不載入完整語法解析器，也不執行專案程式。 */
import { posix } from 'node:path';

/** 支援依賴檢查的語言。 */
export type ImportLanguage = 'script' | 'csharp' | 'python';

/** 一筆引用。 */
export interface ImportRef {
  /** 原始引用文字：相對路徑、套件名稱或命名空間。 */ specifier: string;
  /** 引用語法開始的行，從 1 起算。 */ line: number;
  /** path 表示要換算成專案路徑比對分層 include；module 表示以名稱比對分層 modules。 */ kind: 'path' | 'module';
}

/** 以 TS/JS 規則解析的副檔名。 */
const scriptExtensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

/** TS/JS 引用語法，第 2 個群組為引用路徑；都以遮蔽註解後的文字比對。 */
const scriptPatterns = [
  /\bimport\s+(?:type\s+)?(?:[\w$*{}\s,]+?\s+from\s+)?(['"])([^'"\n]+)\1/g,
  /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"\n]+)\1/g,
  /\bimport\s*\(\s*(['"])([^'"\n]+)\1\s*[,)]/g,
  /\brequire\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g,
];
/** C# using 指示詞：一般、global、static 與別名；using 宣告（using var x = ...）不符合。 */
const csharpUsing = /^[ \t]*(?:global[ \t]+)?using[ \t]+(?:static[ \t]+)?(?:[A-Za-z_]\w*[ \t]*=[ \t]*)?([A-Za-z_][\w.]*)[ \t]*;/gm;
/** Python import a.b, c as d。 */
const pythonImport = /^[ \t]*import[ \t]+([^\n;]+)/gm;
/** Python from x import y；第 1 群組為相對層級的點，第 2 群組為模組，第 3 群組為匯入名稱。 */
const pythonFrom = /^[ \t]*from[ \t]+(\.*)([A-Za-z_][\w.]*)?[ \t]+import[ \t]+\(?([^\n;)]*)/gm;
/** 合法的 Python 識別字或點分模組名稱。 */
const pythonName = /^[A-Za-z_][\w.]*$/;

/** 依副檔名判斷引用語法；回傳 null 表示不支援依賴檢查。 @param path 專案相對路徑。 @returns 語言或 null。 */
export function languageOf(path: string): ImportLanguage | null {
  const extension = posix.extname(path);
  if (scriptExtensions.includes(extension)) return 'script';
  if (extension === '.cs') return 'csharp';
  if (extension === '.py') return 'python';
  return null;
}

/** 找出從 from 開始的行尾位置。 @param input 原文與起點。 @returns 換行字元位置或文字長度。 */
function lineEnd({ text, from }: { text: string; from: number }) {
  const index = text.indexOf('\n', from);
  return index < 0 ? text.length : index;
}

/** 把註解（以及 C#、Python 的字串內容）換成空白，保留換行與字元位置，讓註解或字串中的假引用不被誤判。TS/JS 的字串保留，因為引用路徑本身就是字串。 @param input 原文與語言。 @returns 遮蔽後的文字，長度與原文相同。 */
export function maskSource({ text, language }: { text: string; language: ImportLanguage }): string {
  const output = text.split('');
  const blank = ({ start, end }: { start: number; end: number }) => {
    for (let index = start; index < end; index++) if (output[index] !== '\n' && output[index] !== '\r') output[index] = ' ';
  };
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (language !== 'python' && char === '/' && next === '/') {
      const end = lineEnd({ text, from: index });
      blank({ start: index, end });
      index = end;
    } else if (language !== 'python' && char === '/' && next === '*') {
      const close = text.indexOf('*/', index + 2);
      const end = close < 0 ? text.length : close + 2;
      blank({ start: index, end });
      index = end;
    } else if (language === 'python' && char === '#') {
      const end = lineEnd({ text, from: index });
      blank({ start: index, end });
      index = end;
    } else if (language === 'python' && (text.startsWith('"""', index) || text.startsWith("'''", index))) {
      const quote = text.slice(index, index + 3);
      const close = text.indexOf(quote, index + 3);
      const end = close < 0 ? text.length : close + 3;
      blank({ start: index, end });
      index = end;
    } else if (language === 'csharp' && char === '@' && next === '"') {
      let end = index + 2;
      while (end < text.length) {
        if (text[end] === '"' && text[end + 1] === '"') end += 2;
        else if (text[end] === '"') { end++; break; }
        else end++;
      }
      blank({ start: index, end });
      index = end;
    } else if (char === '"' || char === "'" || (language === 'script' && char === '`')) {
      let end = index + 1;
      while (end < text.length && text[end] !== char) {
        if (text[end] === '\\') end++;
        else if (char !== '`' && text[end] === '\n') break;
        end++;
      }
      end = Math.min(end + 1, text.length);
      if (language !== 'script') blank({ start: index + 1, end: end - 1 });
      index = end;
    } else {
      index++;
    }
  }
  return output.join('');
}

/** 計算字元位置所在的行。 @param input 文字與位置。 @returns 行數，從 1 起算。 */
function lineAt({ text, index }: { text: string; index: number }) {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor++) if (text[cursor] === '\n') line++;
  return line;
}

/** 擷取檔案中的引用；不支援的副檔名回傳 null，讓呼叫端統計未支援檔案數。 @param input 路徑與原文。 @returns 依行數排序的引用。 */
export function extractImports({ path, text }: { path: string; text: string }): ImportRef[] | null {
  const language = languageOf(path);
  if (!language) return null;
  const masked = maskSource({ text, language });
  const refs: ImportRef[] = [];
  const add = ({ specifier, index, kind }: { specifier: string; index: number; kind: ImportRef['kind'] }) => {
    refs.push({ specifier, line: lineAt({ text: masked, index }), kind });
  };
  if (language === 'script') {
    for (const pattern of scriptPatterns) {
      for (const match of masked.matchAll(pattern)) {
        const specifier = match[2];
        add({ specifier, index: match.index, kind: /^\.{1,2}(?:\/|$)/.test(specifier) ? 'path' : 'module' });
      }
    }
  } else if (language === 'csharp') {
    for (const match of masked.matchAll(csharpUsing)) add({ specifier: match[1], index: match.index, kind: 'module' });
  } else {
    for (const match of masked.matchAll(pythonImport)) {
      for (const part of match[1].split(',')) {
        const name = part.trim().split(/\s+/)[0];
        if (pythonName.test(name)) add({ specifier: name, index: match.index, kind: 'module' });
      }
    }
    for (const match of masked.matchAll(pythonFrom)) {
      const [, dots, module = '', names] = match;
      if (!dots) add({ specifier: module, index: match.index, kind: 'module' });
      else if (module) add({ specifier: dots + module, index: match.index, kind: 'path' });
      else {
        const imported = names.split(',').map(part => part.trim().split(/\s+/)[0]).filter(name => pythonName.test(name));
        if (!imported.length) add({ specifier: dots, index: match.index, kind: 'path' });
        for (const name of imported) add({ specifier: dots + name, index: match.index, kind: 'path' });
      }
    }
  }
  return refs.sort((left, right) => left.line - right.line || (left.specifier < right.specifier ? -1 : left.specifier > right.specifier ? 1 : 0));
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-imports.test.ts && npm run check -w @workspace/studio-kit`
Expected: 5 個測試 PASS；`tsc` 無錯誤。若 C# 或 Python 的預期排序不同，檢查排序是否使用字碼比較（`'..config' < '..utils'`、`'os' < 'sys'`）。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/imports.ts tests/studio-kit-imports.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 TS/JS、C#、Python 引用擷取

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: 分層依賴邊界

**Files:**
- Create: `packages/studio-kit/src/boundaries.ts`
- Test: `tests/studio-kit-boundaries.test.ts`

**Interfaces:**
- Consumes: `extractImports`、`languageOf`（Task 3）；`globMatcher`（Task 2）；`Conventions`、`parseConventions`（Task 1）
- Produces:
  - `layersOf({ path, layers }: { path: string; layers: Conventions['layers'] }): string[]`
  - `moduleMatches({ name, patterns }: { name: string; patterns: readonly string[] }): boolean`
  - `resolveScriptPath({ from, specifier, files }: { from: string; specifier: string; files: ReadonlySet<string> }): string`
  - `resolvePythonPath({ from, specifier, files }: { from: string; specifier: string; files: ReadonlySet<string> }): string`
  - `interface BoundaryResult { findings: Finding[]; unsupported: number }`
  - `checkBoundaries({ conventions, files, allFiles, text }: { conventions: Conventions; files: readonly string[]; allFiles: ReadonlySet<string>; text: TextOf }): BoundaryResult`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-boundaries.test.ts`：

```ts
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
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-boundaries.test.ts`
Expected: FAIL，找不到 `boundaries` 模組。

- [ ] **Step 3: 實作 `boundaries.ts`**

`packages/studio-kit/src/boundaries.ts`：

```ts
/** @file 判定檔案所屬分層並檢查分層間的引用限制；純函式，引用由 imports.ts 擷取，只比對路徑與名稱。 */
import { posix } from 'node:path';
import { globMatcher } from './glob';
import { extractImports, languageOf } from './imports';
import type { Finding, TextOf } from './types';
import type { Conventions } from './validation';

/** TS/JS 相對引用省略副檔名時依序嘗試的副檔名。 */
const resolveExtensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

/** 依賴檢查結果。 */
export interface BoundaryResult {
  /** 違反分層限制的引用。 */ findings: Finding[];
  /** 屬於受限分層但副檔名不支援解析引用的檔案數。 */ unsupported: number;
}

/** 列出檔案所屬的全部分層；一個檔案可同時屬於多層，每層的限制都要遵守。 @param input 路徑與分層定義。 @returns 分層名稱。 */
export function layersOf({ path, layers }: { path: string; layers: Conventions['layers'] }): string[] {
  return Object.entries(layers).filter(([, layer]) => globMatcher(layer.include)(path)).map(([name]) => name);
}

/** 跳脫正規式特殊字元。 @param value 原文。 @returns 跳脫後文字。 */
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 以 * 為萬用字元比對模組或命名空間名稱，其餘字元照字面比對。 @param input 名稱與樣式。 @returns 是否符合任一樣式。 */
export function moduleMatches({ name, patterns }: { name: string; patterns: readonly string[] }): boolean {
  return patterns.some(pattern => new RegExp(`^${pattern.split('*').map(escapeRegex).join('.*')}$`).test(name));
}

/** 把 TS/JS 相對引用換算成專案路徑：依序嘗試原路徑、補副檔名、.js 換成 TS 副檔名、index 檔；都找不到時回傳原路徑供 glob 比對。 @param input 引用所在檔案、引用文字與專案檔案集合。 @returns 專案相對路徑。 */
export function resolveScriptPath({ from, specifier, files }: { from: string; specifier: string; files: ReadonlySet<string> }): string {
  const base = posix.normalize(posix.join(posix.dirname(from), specifier));
  const stem = base.replace(/\.[cm]?jsx?$/, '');
  const candidates = [
    base,
    ...resolveExtensions.map(extension => base + extension),
    ...resolveExtensions.map(extension => stem + extension),
    ...resolveExtensions.map(extension => `${base}/index${extension}`),
  ];
  return candidates.find(candidate => files.has(candidate)) ?? base;
}

/** 把 Python 相對引用（.x、..a.b）換算成專案路徑，嘗試模組檔與套件 __init__.py；都不存在時回傳模組路徑本身（例如沒有 __init__.py 的命名空間套件），讓 app/repositories/** 這類 glob 仍能比對。 @param input 引用所在檔案、引用文字與專案檔案集合。 @returns 專案相對路徑。 */
export function resolvePythonPath({ from, specifier, files }: { from: string; specifier: string; files: ReadonlySet<string> }): string {
  const dots = /^\.*/.exec(specifier)?.[0].length ?? 0;
  let directory = posix.dirname(from);
  for (let level = 1; level < dots; level++) directory = posix.dirname(directory);
  const rest = specifier.slice(dots).split('.').filter(Boolean).join('/');
  const base = rest ? posix.join(directory, rest) : directory;
  const candidates = rest ? [`${base}.py`, posix.join(base, '__init__.py')] : [posix.join(base, '__init__.py')];
  return candidates.find(candidate => files.has(candidate)) ?? (rest ? base : candidates[0]);
}

/** 檢查受限分層的檔案是否引用被禁止的分層。 @param input 規範、要檢查的檔案、全部檔案集合與讀檔函式。 @returns 違規與未支援檔案數。 */
export function checkBoundaries({ conventions, files, allFiles, text }: {
  conventions: Conventions; files: readonly string[]; allFiles: ReadonlySet<string>; text: TextOf;
}): BoundaryResult {
  const { layers, boundaries } = conventions;
  const findings: Finding[] = [];
  let unsupported = 0;
  if (!boundaries.length) return { findings, unsupported };
  for (const path of files) {
    const own = layersOf({ path, layers });
    const active = boundaries.filter(boundary => own.includes(boundary.from));
    if (!active.length) continue;
    const language = languageOf(path);
    if (!language) {
      unsupported++;
      continue;
    }
    const source = text(path);
    if (source === undefined) continue;
    for (const ref of extractImports({ path, text: source }) ?? []) {
      const target = ref.kind === 'path'
        ? (language === 'python' ? resolvePythonPath : resolveScriptPath)({ from: path, specifier: ref.specifier, files: allFiles })
        : null;
      const targetLayers = target ? layersOf({ path: target, layers }) : [];
      for (const boundary of active) {
        const hit = boundary.forbid.some(name => (target ? targetLayers.includes(name) : moduleMatches({ name: ref.specifier, patterns: layers[name].modules ?? [] })));
        if (hit) findings.push({ rule: 'boundaries', path, line: ref.line, layer: boundary.from, message: `${boundary.message}（引用 ${ref.specifier}）` });
      }
    }
  }
  return { findings, unsupported };
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-boundaries.test.ts && npm run check -w @workspace/studio-kit`
Expected: 6 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/boundaries.ts tests/studio-kit-boundaries.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入跨語言分層依賴檢查

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: lock 與固定檔

**Files:**
- Create: `packages/studio-kit/src/lock.ts`
- Test: `tests/studio-kit-lock.test.ts`

**Interfaces:**
- Consumes: `Lock`（Task 1）；`Finding`、`TextOf`（Task 1）
- Produces:
  - `lockPath = '.studio/lock.json'`、`conventionsPath = '.studio/conventions.json'`
  - `hashText(text: string): string`
  - `checkLock({ conventionsText, lock }: { conventionsText: string; lock: Lock | null }): Finding[]`
  - `checkFixed({ fixed, lock, files, text }: { fixed: readonly string[]; lock: Lock | null; files: ReadonlySet<string>; text: TextOf }): Finding[]`
  - `createLock({ conventionsText, fixedTexts, tool, now }: { conventionsText: string; fixedTexts: Readonly<Record<string, string>>; tool: string; now: Date }): Lock`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-lock.test.ts`：

```ts
/** @file 驗證 lock 與固定檔：LF 正規化雜湊、尚未 lock、規範被修改、固定檔缺少或被修改。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFixed, checkLock, createLock, hashText } from '../packages/studio-kit/src/lock';
import { parseLock } from '../packages/studio-kit/src/validation';

const conventionsText = '{"schemaVersion":1,"name":"demo","version":"1.0.0"}\n';

test('雜湊前把 CRLF 正規化為 LF', () => {
  assert.equal(hashText('a\r\nb\r\n'), hashText('a\nb\n'));
  assert.notEqual(hashText('a\nb'), hashText('a\nc'));
});

test('產生的 lock 通過格式驗證，固定檔依路徑排序', () => {
  const lock = createLock({ conventionsText, fixedTexts: { 'b.txt': 'b', '.editorconfig': 'root = true\n' }, tool: '1.0.0', now: new Date('2026-11-19T00:00:00.000Z') });
  assert.deepEqual(Object.keys(lock.fixed), ['.editorconfig', 'b.txt']);
  assert.equal(lock.lockedAt, '2026-11-19T00:00:00.000Z');
  assert.deepEqual(parseLock(JSON.stringify(lock)).errors, []);
});

test('尚未 lock 與規範被修改分別回報', () => {
  assert.deepEqual(checkLock({ conventionsText, lock: null }).map(finding => [finding.rule, finding.path]), [['lock', '.studio/lock.json']]);
  const lock = createLock({ conventionsText, fixedTexts: {}, tool: '1.0.0', now: new Date(0) });
  assert.deepEqual(checkLock({ conventionsText: conventionsText.replace(/\n/g, '\r\n'), lock }), []);
  const changed = checkLock({ conventionsText: conventionsText.replace('1.0.0', '1.0.1'), lock });
  assert.deepEqual(changed.map(finding => [finding.rule, finding.path]), [['lock', '.studio/conventions.json']]);
  assert.match(changed[0].message, /負責人確認後重新執行 studio lock/);
});

test('固定檔缺少或修改時回報；換行差異不算修改；尚未 lock 時只回報缺少', () => {
  const lock = createLock({ conventionsText, fixedTexts: { '.editorconfig': 'root = true\n', '.prettierrc': '{}\n' }, tool: '1.0.0', now: new Date(0) });
  const files: Record<string, string> = { '.editorconfig': 'root = true\r\n', '.prettierrc': '{"semi":false}\n' };
  const fixed = ['.editorconfig', '.prettierrc', 'missing.txt'];
  const findings = checkFixed({ fixed, lock, files: new Set(Object.keys(files)), text: path => files[path] });
  assert.deepEqual(findings.map(finding => [finding.path, finding.message]), [
    ['.prettierrc', '固定檔不可修改；需要調整時請由負責人更新後重新執行 studio lock'],
    ['missing.txt', '缺少固定檔'],
  ]);
  const unlocked = checkFixed({ fixed, lock: null, files: new Set(Object.keys(files)), text: path => files[path] });
  assert.deepEqual(unlocked.map(finding => finding.path), ['missing.txt']);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-lock.test.ts`
Expected: FAIL，找不到 `lock` 模組。

- [ ] **Step 3: 實作 `lock.ts`**

`packages/studio-kit/src/lock.ts`：

```ts
/** @file 規範檔與固定檔的雜湊、lock 比對與產生；純函式，讀寫檔案由 CLI 負責。 */
import { createHash } from 'node:crypto';
import type { Finding, TextOf } from './types';
import type { Lock } from './validation';

/** 鎖定紀錄在專案中的固定位置。 */
export const lockPath = '.studio/lock.json';
/** 規範檔在專案中的固定位置。 */
export const conventionsPath = '.studio/conventions.json';

/** 計算 LF 正規化後的 sha256，避免 Windows 換行設定造成誤報。 @param text 檔案文字。 @returns 十六進位雜湊。 */
export function hashText(text: string): string {
  return createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
}

/** 確認規範檔與 lock 紀錄一致；不一致代表規範未經負責人確認。 @param input 規範原文與 lock。 @returns lock 問題。 */
export function checkLock({ conventionsText, lock }: { conventionsText: string; lock: Lock | null }): Finding[] {
  if (!lock) return [{ rule: 'lock', path: lockPath, message: '尚未建立 .studio/lock.json，請由負責人確認規範後執行 studio lock' }];
  if (lock.conventions !== hashText(conventionsText)) return [{ rule: 'lock', path: conventionsPath, message: '規範檔已修改，需經負責人確認後重新執行 studio lock' }];
  return [];
}

/** 確認固定檔存在且內容與 lock 紀錄一致；尚未 lock 時只檢查是否存在，避免同一個原因重複回報。 @param input 固定檔清單、lock、專案檔案與讀檔函式。 @returns 固定檔問題。 */
export function checkFixed({ fixed, lock, files, text }: { fixed: readonly string[]; lock: Lock | null; files: ReadonlySet<string>; text: TextOf }): Finding[] {
  const findings: Finding[] = [];
  for (const path of fixed) {
    if (!files.has(path)) {
      findings.push({ rule: 'fixed', path, message: '缺少固定檔' });
      continue;
    }
    const source = text(path);
    if (source === undefined || !lock) continue;
    if (lock.fixed[path] !== hashText(source)) findings.push({ rule: 'fixed', path, message: '固定檔不可修改；需要調整時請由負責人更新後重新執行 studio lock' });
  }
  return findings;
}

/** 依目前規範與固定檔產生 lock 內容。 @param input 規範原文、固定檔文字、工具版本與時間。 @returns lock 物件。 */
export function createLock({ conventionsText, fixedTexts, tool, now }: {
  conventionsText: string; fixedTexts: Readonly<Record<string, string>>; tool: string; now: Date;
}): Lock {
  return {
    schemaVersion: 1,
    tool,
    lockedAt: now.toISOString(),
    conventions: hashText(conventionsText),
    fixed: Object.fromEntries(Object.keys(fixedTexts).sort().map(path => [path, hashText(fixedTexts[path])])),
  };
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-lock.test.ts && npm run check -w @workspace/studio-kit`
Expected: 4 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/lock.ts tests/studio-kit-lock.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入規範鎖定與固定檔檢查

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: 重複 UI 選配檢查

**Files:**
- Create: `packages/studio-kit/src/duplicate-ui.ts`（行為同 `apps/api/src/ui-duplication.ts`，改為注入 TypeScript）
- Test: `tests/studio-kit-duplicate-ui.test.ts`

**Interfaces:**
- Consumes: `globMatcher`；`DuplicateUiAdapter`；`Finding`、`TextOf`、`TypeScriptApi`
- Produces:
  - `findDuplicateUi({ sources, minRepeats, typescript }: { sources: readonly UiSource[]; minRepeats: number; typescript: TypeScriptApi }): UiDuplicate[]`
  - `checkDuplicateUi({ adapter, files, text, typescript, changed }: { adapter: DuplicateUiAdapter; files: readonly string[]; text: TextOf; typescript: TypeScriptApi; changed: ReadonlySet<string> | null }): Finding[]`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-duplicate-ui.test.ts`：

```ts
/** @file 驗證 studio-kit 的重複 UI 偵測與 apps/api 版本行為一致，並驗證變動模式只回報涉及變動檔案的重複組。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { checkDuplicateUi, findDuplicateUi } from '../packages/studio-kit/src/duplicate-ui';

/** 結構相同、只差文字與資料的卡片。 @param input 標題與內容變數名稱。 @returns JSX 片段。 */
const card = ({ title, value }: { title: string; value: string }) => `<section className="card"><h2>${title}</h2><p>{${value}}</p></section>`;

test('跨檔出現三次的相同結構回報一次，位置依路徑與行數排序', () => {
  const result = findDuplicateUi({ typescript: ts, minRepeats: 3, sources: [
    { path: 'b/Orders.tsx', text: `export const A = () => <main>\n${card({ title: '訂單', value: 'orders' })}\n</main>;\n` },
    { path: 'a/Home.tsx', text: `export const B = () => <div>\n${card({ title: '客戶', value: 'customers' })}\n${card({ title: '商品', value: 'products' })}\n</div>;\n` },
  ] });
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].occurrences, [{ path: 'a/Home.tsx', line: 2 }, { path: 'a/Home.tsx', line: 3 }, { path: 'b/Orders.tsx', line: 2 }]);
});

test('外層已回報時內層不重複回報；未達門檻、改用元件或 map 都不回報', () => {
  const block = '<article><header><h3>標題</h3><span>說明</span></header><p>內容</p></article>';
  const repeated = findDuplicateUi({ typescript: ts, minRepeats: 3, sources: [{ path: 'Page.tsx', text: `export const P = () => <>${block}${block}${block}</>;\n` }] });
  assert.equal(repeated.length, 1);
  assert.equal(repeated[0].elements, 5);
  assert.deepEqual(findDuplicateUi({ typescript: ts, minRepeats: 3, sources: [{ path: 'Page.tsx', text: `export const P = () => <>${block}${block}</>;\n` }] }), []);
  const component = '<Button variant="primary" onClick={save}>儲存</Button>';
  assert.deepEqual(findDuplicateUi({ typescript: ts, minRepeats: 3, sources: [{ path: 'Form.tsx', text: `export const F = () => <div>${component}${component}${component}</div>;\n` }] }), []);
  const button = '<button className="rounded px-4 py-2 bg-blue-600 text-white" onClick={save}>儲存</button>';
  assert.equal(findDuplicateUi({ typescript: ts, minRepeats: 3, sources: [{ path: 'Form.tsx', text: `export const F = () => <div>${button}${button}${button}</div>;\n` }] }).length, 1);
});

test('轉成規範問題時附上其他位置；變動模式只回報涉及變動檔案的重複組', () => {
  const files: Record<string, string> = {
    'web/Home.tsx': `export const H = () => <div>\n${card({ title: '甲', value: 'a' })}\n${card({ title: '乙', value: 'b' })}\n${card({ title: '丙', value: 'c' })}\n</div>;\n`,
    'web/Note.ts': 'export const note = 1;\n',
  };
  const adapter = { include: ['web/**/*.tsx'], minRepeats: 3 };
  const findings = checkDuplicateUi({ adapter, files: Object.keys(files), text: path => files[path], typescript: ts, changed: null });
  assert.deepEqual(findings, [{
    rule: 'tsx-duplicate-ui', path: 'web/Home.tsx', line: 2,
    message: '相同的 UI 結構出現 3 次（另見 web/Home.tsx:3、web/Home.tsx:4），請抽成元件或改用陣列 map 渲染',
  }]);
  assert.deepEqual(checkDuplicateUi({ adapter, files: Object.keys(files), text: path => files[path], typescript: ts, changed: new Set(['web/Other.tsx']) }), []);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-duplicate-ui.test.ts`
Expected: FAIL，找不到 `duplicate-ui` 模組。

- [ ] **Step 3: 實作 `duplicate-ui.ts`**

`packages/studio-kit/src/duplicate-ui.ts`：

```ts
/** @file 選配 tsx-duplicate-ui 檢查：找出重複出現的 JSX 結構並提示抽成元件；純函式，TypeScript 模組由呼叫端注入，工具本身不打包 TypeScript。 */
import type * as TS from 'typescript';
import { globMatcher } from './glob';
import type { Finding, TextOf, TypeScriptApi } from './types';
import type { DuplicateUiAdapter } from './validation';

/** 一個要分析的前端原始檔。 */
export interface UiSource {
  /** 專案相對路徑，用於回報位置。 */ path: string;
  /** 檔案原文。 */ text: string;
}
/** 重複結構的一個出現位置。 */
export interface UiOccurrence {
  /** 專案相對路徑。 */ path: string;
  /** 結構起始的原始碼行數，從 1 起算。 */ line: number;
}
/** 一組結構相同、應考慮抽成元件的 UI。 */
export interface UiDuplicate {
  /** 依路徑與行數排序的出現位置，數量不少於門檻。 */ occurrences: UiOccurrence[];
  /** 結構內的 JSX 元素數，越大代表重複的區塊越完整。 */ elements: number;
}

/** 至少含這麼多個 HTML 元素才算一段有意義的結構；已抽成元件的標籤不計入，避免把正常使用元件視為重複。 */
const minIntrinsic = 3;
/** 單一元素的 className 至少有這麼多個 class，才把它視為一組可重用的樣式。 */
const minClassTokens = 4;

/** 一段 JSX 的結構摘要。 */
interface Shape {
  /** 結構指紋：標籤、屬性名稱、靜態 className 與子結構；文字與運算式內容不列入，因此只差資料的區塊會視為相同。 */ key: string;
  /** 結構內的 HTML 元素數。 */ intrinsic: number;
  /** 結構內的所有 JSX 元素數。 */ elements: number;
  /** 結構內是否有帶長 className 的 HTML 元素。 */ styled: boolean;
}
/** 一個可能重複的結構及其位置。 */
interface Candidate extends UiOccurrence {
  /** 同 Shape.key。 */ key: string;
  /** 起始字元位置，用來判斷是否包在已回報的結構內。 */ start: number;
  /** 結束字元位置。 */ end: number;
  /** 同 Shape.elements。 */ elements: number;
}

/** 找出出現次數達門檻的相同結構；只回報最外層的重複，包在已回報結構內的子結構不再重複回報。 @param input 原始檔、門檻次數與 TypeScript 模組。 @returns 依區塊大小由大到小排列的重複組。 */
export function findDuplicateUi({ sources, minRepeats, typescript: ts }: { sources: readonly UiSource[]; minRepeats: number; typescript: TypeScriptApi }): UiDuplicate[] {
  /** 取得 className 或 class 的靜態字串；動態組合的樣式無法比較，回傳 undefined。 */
  const staticClasses = (attribute: TS.JsxAttribute) => {
    const name = attribute.name.getText();
    if (name !== 'className' && name !== 'class') return undefined;
    const value = attribute.initializer;
    const literal = value && ts.isJsxExpression(value) ? value.expression : value;
    if (!literal || !(ts.isStringLiteral(literal) || ts.isNoSubstitutionTemplateLiteral(literal))) return undefined;
    return literal.text.split(/\s+/).filter(Boolean).sort();
  };

  /** 產生 JSX 節點的結構摘要。 */
  const describe = (node: TS.JsxElement | TS.JsxSelfClosingElement | TS.JsxFragment): Shape => {
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined;
    const tag = opening ? opening.tagName.getText() : '<>';
    /** 小寫開頭且不含點號的是 HTML 元素；元件標籤代表已經抽象過。 */
    const intrinsic = opening ? /^[a-z][\w-]*$/.test(tag) : false;
    let styled = false;
    const attributes = (opening?.attributes.properties ?? []).map(attribute => {
      if (!ts.isJsxAttribute(attribute)) return '...';
      const classes = staticClasses(attribute);
      if (!classes) return attribute.name.getText();
      if (intrinsic && classes.length >= minClassTokens) styled = true;
      return `${attribute.name.getText()}="${classes.join(' ')}"`;
    }).sort();
    const children = ts.isJsxSelfClosingElement(node) ? [] : node.children.flatMap((child): Array<string | Shape> => {
      if (ts.isJsxText(child)) return child.containsOnlyTriviaWhiteSpaces ? [] : ['#text'];
      if (ts.isJsxExpression(child)) return child.expression ? ['{}'] : [];
      return [describe(child)];
    });
    const shapes = children.filter((child): child is Shape => typeof child !== 'string');
    return {
      key: `<${tag} ${attributes.join(' ')}>${children.map(child => (typeof child === 'string' ? child : child.key)).join('')}</${tag}>`,
      intrinsic: (intrinsic ? 1 : 0) + shapes.reduce((sum, child) => sum + child.intrinsic, 0),
      elements: (opening ? 1 : 0) + shapes.reduce((sum, child) => sum + child.elements, 0),
      styled: styled || shapes.some(child => child.styled),
    };
  };

  /** 依結構指紋分組的候選位置。 */
  const groups = new Map<string, Candidate[]>();
  for (const { path, text } of sources) {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: TS.Node) => {
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
        const shape = describe(node);
        if (shape.intrinsic >= minIntrinsic || shape.styled) {
          const start = node.getStart(source);
          const candidate = { key: shape.key, path, line: source.getLineAndCharacterOfPosition(start).line + 1, start, end: node.getEnd(), elements: shape.elements };
          groups.set(shape.key, [...(groups.get(shape.key) ?? []), candidate]);
        }
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(source, visit);
  }
  /** 已回報的範圍；較小的結構若落在其中，代表抽出外層元件時會一併處理。 */
  const covered: Candidate[] = [];
  const result: UiDuplicate[] = [];
  const ordered = [...groups.values()].filter(group => group.length >= minRepeats).sort((left, right) => right[0].elements - left[0].elements);
  for (const group of ordered) {
    const open = group.filter(item => !covered.some(range => range.path === item.path && range.start <= item.start && item.end <= range.end));
    if (open.length < minRepeats) continue;
    covered.push(...open);
    const occurrences = open.map(({ path, line }) => ({ path, line })).sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : left.line - right.line));
    result.push({ occurrences, elements: open[0].elements });
  }
  return result;
}

/** 依 adapter 設定分析符合的 JSX/TSX 檔案並轉成規範問題；變動模式只回報至少有一個位置在變動檔案中的重複組。 @param input 設定、候選檔案、讀檔函式、TypeScript 模組與變動清單。 @returns 重複 UI 問題。 */
export function checkDuplicateUi({ adapter, files, text, typescript, changed }: {
  adapter: DuplicateUiAdapter; files: readonly string[]; text: TextOf; typescript: TypeScriptApi; changed: ReadonlySet<string> | null;
}): Finding[] {
  const matches = globMatcher(adapter.include);
  const sources = files.filter(path => /\.[jt]sx$/.test(path) && matches(path)).flatMap(path => {
    const source = text(path);
    return source === undefined ? [] : [{ path, text: source }];
  });
  return findDuplicateUi({ sources, minRepeats: adapter.minRepeats, typescript })
    .filter(group => !changed || group.occurrences.some(item => changed.has(item.path)))
    .map(({ occurrences }): Finding => {
      const [first, ...others] = occurrences;
      const listed = others.slice(0, 5).map(item => `${item.path}:${item.line}`).join('、') + (others.length > 5 ? ' 等' : '');
      return { rule: 'tsx-duplicate-ui', path: first.path, line: first.line, message: `相同的 UI 結構出現 ${occurrences.length} 次（另見 ${listed}），請抽成元件或改用陣列 map 渲染` };
    });
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-duplicate-ui.test.ts tests/ui-duplication.test.ts && npm run check -w @workspace/studio-kit`
Expected: 新舊兩版測試都 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/duplicate-ui.ts tests/studio-kit-duplicate-ui.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入選配的重複 UI 檢查

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: 檢查引擎

**Files:**
- Create: `packages/studio-kit/src/engine.ts`
- Test: `tests/studio-kit-engine.test.ts`

**Interfaces:**
- Consumes: Task 1–6 的全部匯出
- Produces:
  - `ruleOrder: readonly RuleId[]`（`lock`、`required`、`naming`、`headers`、`content`、`boundaries`、`fixed`、`tsx-duplicate-ui`）
  - `checkRequired({ required, files }: { required: Conventions['required']; files: ReadonlySet<string> }): Finding[]`
  - `interface CheckInput { conventionsText: string; lockText: string | null; files: readonly string[]; skipped?: readonly Skipped[]; read: (path: string) => ReadResult; changed: readonly string[] | null; loadTypeScript?: (directories: string[]) => TypeScriptApi | null }`
  - `interface EngineResult { conventions: Conventions | null; configErrors: ConfigError[]; findings: Finding[]; skipped: Skipped[]; staleExceptions: Array<{ rule: RuleId; path: string }>; notes: string[]; summary: { files: number; failed: number; excepted: number; skipped: number; unsupportedImports: number } }`
  - `checkProject(input: CheckInput): EngineResult`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-engine.test.ts`：

```ts
/** @file 驗證檢查引擎的串接：設定錯誤、lock、必要項目、例外與過期例外、--changed 範圍、ignore、.studio 排除、略過清單、排序與 TypeScript 注入。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { checkProject, type CheckInput } from '../packages/studio-kit/src/engine';
import { createLock } from '../packages/studio-kit/src/lock';

/** 以記憶體檔案執行引擎；預設附上與規範相符的 lock，測試只需描述規範與檔案。 */
function run({ conventions, files, changed = null, lock = true, loadTypeScript = () => ts }: {
  /** 規範欄位，會補上 schemaVersion、name、version。 */ conventions: Record<string, unknown>;
  /** 專案檔案路徑與內容；內容為 null 代表讀不到。 */ files: Record<string, string | null>;
  /** 變動檔案；null 為完整檢查。 */ changed?: string[] | null;
  /** true 依目前規範產生 lock，false 為沒有 lock，字串為 lock 原文。 */ lock?: boolean | string;
  /** TypeScript 載入函式。 */ loadTypeScript?: CheckInput['loadTypeScript'];
}) {
  const conventionsText = JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', ...conventions });
  const fixed = (conventions.fixed as string[] | undefined) ?? [];
  const fixedTexts = Object.fromEntries(fixed.filter(path => typeof files[path] === 'string').map(path => [path, files[path] as string]));
  const lockText = lock === true ? JSON.stringify(createLock({ conventionsText, fixedTexts, tool: 'test', now: new Date(0) })) : lock === false ? null : lock;
  return checkProject({
    conventionsText, lockText, files: Object.keys(files), changed, loadTypeScript,
    read: path => { const text = files[path]; return typeof text === 'string' ? { text } : { skip: '無法讀取' }; },
  });
}

test('規範設定錯誤時不做任何檢查', () => {
  const result = run({ conventions: { naming: [{ include: 'src/**' }] }, files: { 'src/Bad.ts': '' } });
  assert.equal(result.conventions, null);
  assert.deepEqual(result.configErrors.map(error => error.path), ['naming[0].style']);
  assert.deepEqual(result.findings, []);
});

test('lock 格式錯誤是設定錯誤；沒有 lock 是 lock 問題', () => {
  assert.ok(run({ conventions: {}, files: {}, lock: '{}' }).configErrors.every(error => error.path.startsWith('lock.json:')));
  assert.deepEqual(run({ conventions: {}, files: {}, lock: false }).findings.map(finding => finding.rule), ['lock']);
});

test('必要檔案須在清單中，必要資料夾須至少有一個檔案', () => {
  const result = run({ conventions: { required: { files: ['AGENTS.md', 'README.md'], directories: ['src', 'docs'] } }, files: { 'AGENTS.md': '', 'src/a.ts': '' } });
  assert.deepEqual(result.findings.map(finding => [finding.rule, finding.path]), [['required', 'README.md'], ['required', 'docs']]);
});

test('例外標為已核准且不計入失敗；沒有對應問題的例外列為過期', () => {
  const result = run({
    conventions: {
      naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }],
      exceptions: [
        { rule: 'naming', path: 'src/LegacyName.ts', reason: '沿用既有匯入路徑', approvedBy: '工程主管' },
        { rule: 'naming', path: 'src/removed.ts', reason: '檔案已經刪除了', approvedBy: '工程主管' },
      ],
    },
    files: { 'src/LegacyName.ts': '', 'src/OtherName.ts': '' },
  });
  assert.deepEqual(result.findings.map(finding => [finding.path, finding.exception?.approvedBy]), [['src/LegacyName.ts', '工程主管'], ['src/OtherName.ts', undefined]]);
  assert.deepEqual(result.staleExceptions, [{ rule: 'naming', path: 'src/removed.ts' }]);
  assert.equal(result.summary.failed, 1);
  assert.equal(result.summary.excepted, 1);
});

test('--changed 只檢查變動檔案的檔案層級規則，必要項目與 lock 仍全檢，不回報過期例外', () => {
  const result = run({
    conventions: {
      required: { files: ['AGENTS.md'] },
      naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }],
      exceptions: [{ rule: 'naming', path: 'src/removed.ts', reason: '檔案已經刪除了', approvedBy: '工程主管' }],
    },
    files: { 'src/NewName.ts': '', 'src/OldName.ts': '' },
    changed: ['src/NewName.ts'],
  });
  assert.deepEqual(result.findings.map(finding => [finding.rule, finding.path]), [['required', 'AGENTS.md'], ['naming', 'src/NewName.ts']]);
  assert.deepEqual(result.staleExceptions, []);
});

test('ignore 與 .studio 底下的檔案不受檔案層級規則檢查', () => {
  const result = run({
    conventions: { ignore: ['vendor/**'], headers: [{ include: '**/*.mjs', pattern: '^/\\*\\* @file', message: '缺檔頭' }] },
    files: { 'vendor/lib.mjs': '', '.studio/studio.mjs': '', 'src/app.mjs': '' },
  });
  assert.deepEqual(result.findings.map(finding => finding.path), ['src/app.mjs']);
  assert.equal(result.summary.files, 1);
});

test('讀不到的檔案列入略過清單，不算失敗', () => {
  const result = run({ conventions: { headers: [{ include: '*.ts', pattern: '^x', message: '缺檔頭' }] }, files: { 'a.ts': null } });
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.skipped, [{ path: 'a.ts', reason: '無法讀取' }]);
  assert.equal(result.summary.skipped, 1);
});

test('問題依規則順序、路徑、行數排序', () => {
  const result = run({
    conventions: { required: { files: ['AGENTS.md'] }, naming: [{ include: '*.ts', style: 'kebab-case' }], content: [{ include: '*.ts', forbid: 'TODO', message: '移除 TODO' }] },
    files: { 'B.ts': 'TODO\nTODO\n', 'a.ts': 'TODO\n' },
    lock: false,
  });
  assert.deepEqual(result.findings.map(finding => `${finding.rule}:${finding.path}:${finding.line ?? ''}`), [
    'lock:.studio/lock.json:', 'required:AGENTS.md:', 'naming:B.ts:', 'content:B.ts:1', 'content:B.ts:2', 'content:a.ts:1',
  ]);
});

test('依賴檢查計入不支援的檔案數', () => {
  const result = run({
    conventions: {
      layers: { web: { include: 'web/**', description: '前端' }, api: { include: 'api/**', description: '後端' } },
      boundaries: [{ from: 'web', forbid: ['api'], message: '前端不可引用後端' }],
    },
    files: { 'web/App.vue': '', 'web/main.ts': "import '../api/db';\n", 'api/db.ts': '' },
  });
  assert.deepEqual(result.findings.map(finding => [finding.rule, finding.path, finding.line]), [['boundaries', 'web/main.ts', 1]]);
  assert.equal(result.summary.unsupportedImports, 1);
});

test('重複 UI 使用注入的 TypeScript；找不到時略過並留下說明', () => {
  const panel = '<section><h2>{title}</h2><p>{body}</p></section>';
  const files = { 'web/Summary.tsx': `export const S = () => <div>${panel}${panel}${panel}</div>;\n` };
  const conventions = { adapters: { 'tsx-duplicate-ui': { include: ['web/**/*.tsx'] } } };
  const directories: string[][] = [];
  const found = run({ conventions, files, loadTypeScript: list => { directories.push(list); return ts; } });
  assert.deepEqual(found.findings.map(finding => finding.rule), ['tsx-duplicate-ui']);
  assert.deepEqual(directories, [['.', 'web']]);
  const missing = run({ conventions, files, loadTypeScript: () => null });
  assert.deepEqual(missing.findings, []);
  assert.ok(missing.notes.some(note => note.includes('typescript')));
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-engine.test.ts`
Expected: FAIL，找不到 `engine` 模組。

- [ ] **Step 3: 實作 `engine.ts`**

`packages/studio-kit/src/engine.ts`：

```ts
/** @file 檢查引擎：解析規範與 lock、串接各規則並套用例外；純函式，檔案清單、讀檔與 TypeScript 載入都由呼叫端注入，Studio 與 CLI 共用。 */
import { posix } from 'node:path';
import { checkBoundaries } from './boundaries';
import { checkDuplicateUi } from './duplicate-ui';
import { globMatcher } from './glob';
import { checkFixed, checkLock } from './lock';
import { checkNaming, directoriesOf } from './naming';
import { checkContent, checkHeaders } from './text-rules';
import type { Finding, ReadResult, Skipped, TextOf, TypeScriptApi } from './types';
import { parseConventions, parseLock, type ConfigError, type Conventions, type Lock, type RuleId } from './validation';

/** 輸出時的規則順序，與設計文件的執行順序一致，讓同一次執行輸出穩定。 */
export const ruleOrder: readonly RuleId[] = ['lock', 'required', 'naming', 'headers', 'content', 'boundaries', 'fixed', 'tsx-duplicate-ui'];
/** 工具自己的資料夾，不受檔案層級規則檢查。 */
const studioDirectory = '.studio/';

/** 引擎輸入。 */
export interface CheckInput {
  /** .studio/conventions.json 原文；解析與雜湊都用它。 */ conventionsText: string;
  /** .studio/lock.json 原文；不存在時為 null。 */ lockText: string | null;
  /** 專案內全部檔案的 POSIX 相對路徑，已排除 .gitignore 或預設排除清單。 */ files: readonly string[];
  /** 列檔階段已判定無法檢查的檔案（符號連結、過大）。 */ skipped?: readonly Skipped[];
  /** 讀取檔案文字；不能檢查時回傳略過原因。 */ read: (path: string) => ReadResult;
  /** --changed 模式的變動檔案；完整檢查為 null。 */ changed: readonly string[] | null;
  /** 載入使用者專案的 TypeScript，參數為依序嘗試的專案相對資料夾；找不到回傳 null。 */ loadTypeScript?: (directories: string[]) => TypeScriptApi | null;
}

/** 引擎輸出；CLI 再加上外部指令結果組成報告。 */
export interface EngineResult {
  /** 驗證後的規範；設定錯誤時為 null。 */ conventions: Conventions | null;
  /** 規範或 lock 的設定錯誤。 */ configErrors: ConfigError[];
  /** 依規則順序、路徑、行數排序的問題，含已核准的例外。 */ findings: Finding[];
  /** 無法檢查的檔案。 */ skipped: Skipped[];
  /** 沒有對應任何問題的例外；--changed 模式一律為空。 */ staleExceptions: Array<{ rule: RuleId; path: string }>;
  /** 需要讓使用者知道的說明，例如略過了哪項檢查。 */ notes: string[];
  /** 統計數字。 */ summary: { files: number; failed: number; excepted: number; skipped: number; unsupportedImports: number };
}

/** 檢查必要檔案與資料夾；資料夾須為至少一個檔案的上層。 @param input 必要項目與全部檔案。 @returns 必要項目問題。 */
export function checkRequired({ required, files }: { required: Conventions['required']; files: ReadonlySet<string> }): Finding[] {
  const directories = new Set(directoriesOf([...files]));
  return [
    ...required.files.filter(path => !files.has(path)).map((path): Finding => ({ rule: 'required', path, message: '缺少規範要求的檔案' })),
    ...required.directories
      .filter(path => !directories.has(path.replace(/\/+$/, '')))
      .map((path): Finding => ({ rule: 'required', path, message: '缺少規範要求的資料夾（資料夾內至少要有一個檔案）' })),
  ];
}

/** 比較兩筆問題的輸出順序。 */
function compareFindings(left: Finding, right: Finding) {
  return ruleOrder.indexOf(left.rule) - ruleOrder.indexOf(right.rule)
    || (left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
    || (left.line ?? 0) - (right.line ?? 0)
    || (left.message < right.message ? -1 : left.message > right.message ? 1 : 0);
}

/** 設定錯誤時的空結果。 @param configErrors 設定錯誤。 @returns 不含檢查結果的輸出。 */
function failed(configErrors: ConfigError[]): EngineResult {
  return { conventions: null, configErrors, findings: [], skipped: [], staleExceptions: [], notes: [], summary: { files: 0, failed: 0, excepted: 0, skipped: 0, unsupportedImports: 0 } };
}

/** 依規範檢查專案。 @param input 規範、lock、檔案清單與注入的讀檔函式。 @returns 檢查結果。 */
export function checkProject(input: CheckInput): EngineResult {
  const parsed = parseConventions(input.conventionsText);
  if (!parsed.value) return failed(parsed.errors);
  const conventions = parsed.value;
  let lock: Lock | null = null;
  if (input.lockText !== null) {
    const parsedLock = parseLock(input.lockText);
    if (!parsedLock.value) return failed(parsedLock.errors);
    lock = parsedLock.value;
  }

  const ignored = globMatcher(conventions.ignore);
  const files = input.files.filter(path => !ignored(path)).sort();
  const allFiles = new Set(files);
  /** 略過清單以路徑去重，列檔與讀檔階段都會加入。 */
  const skipped = new Map<string, string>();
  for (const entry of input.skipped ?? []) if (!ignored(entry.path)) skipped.set(entry.path, entry.reason);
  /** 每個檔案只讀一次，多條規則共用。 */
  const cache = new Map<string, string | undefined>();
  const text: TextOf = path => {
    if (cache.has(path)) return cache.get(path);
    const result = input.read(path);
    const value = 'text' in result ? result.text : undefined;
    if ('skip' in result) skipped.set(path, result.skip);
    cache.set(path, value);
    return value;
  };
  const changed = input.changed ? new Set(input.changed) : null;
  const checked = files.filter(path => !path.startsWith(studioDirectory) && (!changed || changed.has(path)));
  const notes: string[] = [];

  const boundaries = checkBoundaries({ conventions, files: checked, allFiles, text });
  const findings: Finding[] = [
    ...checkLock({ conventionsText: input.conventionsText, lock }),
    ...checkRequired({ required: conventions.required, files: allFiles }),
    ...checkNaming({ rules: conventions.naming, files: checked }),
    ...checkHeaders({ rules: conventions.headers, files: checked, text }),
    ...checkContent({ rules: conventions.content, files: checked, text }),
    ...boundaries.findings,
    ...checkFixed({ fixed: conventions.fixed, lock, files: allFiles, text }),
  ];

  const adapter = conventions.adapters['tsx-duplicate-ui'];
  if (adapter) {
    const matches = globMatcher(adapter.include);
    const sources = files.filter(path => !path.startsWith(studioDirectory) && /\.[jt]sx$/.test(path) && matches(path));
    if (sources.length) {
      const typescript = input.loadTypeScript?.(['.', posix.dirname(sources[0])]) ?? null;
      if (typescript) findings.push(...checkDuplicateUi({ adapter, files: sources, text, typescript, changed }));
      else notes.push('找不到專案的 typescript 套件，已略過重複 UI 檢查（tsx-duplicate-ui）；安裝前端依賴後即可檢查');
    }
  }

  const used = new Set<number>();
  const resolved = findings.map(finding => {
    const index = conventions.exceptions.findIndex(entry => entry.rule === finding.rule && entry.path === finding.path);
    if (index < 0) return finding;
    used.add(index);
    const { reason, approvedBy } = conventions.exceptions[index];
    return { ...finding, exception: { reason, approvedBy } };
  }).sort(compareFindings);
  const staleExceptions = changed ? [] : conventions.exceptions.filter((_, index) => !used.has(index)).map(({ rule, path }) => ({ rule, path }));
  const excepted = resolved.filter(finding => finding.exception).length;

  return {
    conventions,
    configErrors: [],
    findings: resolved,
    skipped: [...skipped].map(([path, reason]) => ({ path, reason })).sort((left, right) => (left.path < right.path ? -1 : 1)),
    staleExceptions,
    notes,
    summary: { files: checked.length, failed: resolved.length - excepted, excepted, skipped: skipped.size, unsupportedImports: boundaries.unsupported },
  };
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-engine.test.ts && npm run check -w @workspace/studio-kit`
Expected: 10 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/engine.ts tests/studio-kit-engine.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入串接規則與例外的檢查引擎

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: 報告與輸出

**Files:**
- Create: `packages/studio-kit/src/report.ts`
- Test: `tests/studio-kit-report.test.ts`

**Interfaces:**
- Consumes: `EngineResult`（Task 7）；`Finding`、`Skipped`；`ConfigError`、`RuleId`
- Produces:
  - `interface CommandResult { id: string; name: string; run: string; status: 'passed' | 'failed' | 'not-found' | 'timeout'; exitCode: number | null; durationMs: number; outputTail: string }`
  - `interface CheckReport`（設計文件第 4 節欄位，加上 `notes: string[]`）
  - `ruleLabels: Record<RuleId, string>`
  - `buildReport({ result, commands, mode, toolVersion }: { result: EngineResult; commands: CommandResult[]; mode: 'full' | 'changed'; toolVersion: string }): CheckReport`
  - `exitCodeOf(report: CheckReport): 0 | 1 | 2`
  - `formatText({ report, color }: { report: CheckReport; color: boolean }): string`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-report.test.ts`：

```ts
/** @file 驗證報告組成、結束碼與文字輸出：已核准、過期例外、外部指令各狀態、色彩開關與略過清單上限。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineResult } from '../packages/studio-kit/src/engine';
import { buildReport, exitCodeOf, formatText, type CommandResult } from '../packages/studio-kit/src/report';
import { parseConventions, type Conventions } from '../packages/studio-kit/src/validation';

const conventions = parseConventions('{"schemaVersion":1,"name":"aspnet-api","version":"1.0.0"}').value as Conventions;

/** 建立引擎結果，測試只覆寫關心的欄位。 @param override 欄位。 @returns 引擎結果。 */
function result(override: Partial<EngineResult> = {}): EngineResult {
  return { conventions, configErrors: [], findings: [], skipped: [], staleExceptions: [], notes: [], summary: { files: 214, failed: 0, excepted: 0, skipped: 2, unsupportedImports: 0 }, ...override };
}
/** 建立外部指令結果。 @param override 欄位。 @returns 指令結果。 */
function command(override: Partial<CommandResult>): CommandResult {
  return { id: 'build', name: '建置', run: 'dotnet build -warnaserror', status: 'passed', exitCode: 0, durationMs: 3200, outputTail: '', ...override };
}

test('結束碼：通過為 0、未核准問題或指令失敗為 1、設定錯誤為 2', () => {
  const ok = buildReport({ result: result(), commands: [command({})], mode: 'full', toolVersion: '1.0.0' });
  assert.equal(ok.ok, true);
  assert.equal(exitCodeOf(ok), 0);
  const excepted = result({ findings: [{ rule: 'naming', path: 'a.cs', message: '命名', exception: { reason: '沿用既有路徑', approvedBy: '工程主管' } }], summary: { ...result().summary, excepted: 1 } });
  assert.equal(exitCodeOf(buildReport({ result: excepted, commands: [], mode: 'full', toolVersion: '1.0.0' })), 0);
  const findings = result({ findings: [{ rule: 'naming', path: 'a.cs', message: '命名' }], summary: { ...result().summary, failed: 1 } });
  assert.equal(exitCodeOf(buildReport({ result: findings, commands: [], mode: 'full', toolVersion: '1.0.0' })), 1);
  assert.equal(exitCodeOf(buildReport({ result: result(), commands: [command({ status: 'not-found', exitCode: 127 })], mode: 'full', toolVersion: '1.0.0' })), 1);
  const config = buildReport({ result: { ...result(), conventions: null, configErrors: [{ path: 'name', message: '缺少' }] }, commands: [], mode: 'full', toolVersion: '1.0.0' });
  assert.equal(config.conventions, null);
  assert.equal(exitCodeOf(config), 2);
});

test('略過清單最多 300 筆', () => {
  const skipped = Array.from({ length: 301 }, (_, index) => ({ path: `f${index}`, reason: '超過 1 MiB' }));
  assert.equal(buildReport({ result: result({ skipped }), commands: [], mode: 'full', toolVersion: '1.0.0' }).skipped.length, 300);
});

test('文字輸出列出問題、已核准、過期例外、指令與摘要，關閉色彩時沒有色碼', () => {
  const report = buildReport({
    result: result({
      findings: [
        { rule: 'boundaries', path: 'src/Api/Controllers/OrdersController.cs', line: 5, layer: 'controllers', message: 'Controller 只能透過 service 取得資料（引用 MyApp.Infrastructure.Data）' },
        { rule: 'naming', path: 'src/Api/Controllers/HealthCheck.cs', message: '命名', exception: { reason: '沿用既有監控路徑', approvedBy: '工程主管' } },
      ],
      staleExceptions: [{ rule: 'naming', path: 'src/Old.cs' }],
      notes: ['未使用 git，已走訪資料夾並套用預設排除清單'],
      summary: { files: 214, failed: 1, excepted: 1, skipped: 2, unsupportedImports: 3 },
    }),
    commands: [
      command({ id: 'format', name: '格式檢查', run: 'dotnet format --verify-no-changes' }),
      command({ status: 'failed', exitCode: 1, outputTail: Array.from({ length: 30 }, (_, index) => `第 ${index + 1} 行`).join('\n') }),
      command({ id: 'lint', name: '靜態檢查', run: 'ruff check .', status: 'not-found', exitCode: 127 }),
    ],
    mode: 'full',
    toolVersion: '1.0.0',
  });
  const text = formatText({ report, color: false });
  assert.ok(!text.includes('\u001b['));
  assert.match(text, /^studio check：aspnet-api 1\.0\.0（studio 1\.0\.0）\n/);
  assert.match(text, /✗ 依賴邊界  src\/Api\/Controllers\/OrdersController\.cs:5\n {4}Controller 只能透過 service 取得資料（引用 MyApp\.Infrastructure\.Data）/);
  assert.match(text, /• 已核准  src\/Api\/Controllers\/HealthCheck\.cs 命名（沿用既有監控路徑／工程主管）/);
  assert.match(text, /! 過期例外  src\/Old\.cs 命名/);
  assert.match(text, /✓ 格式檢查  dotnet format --verify-no-changes（3\.2 秒）/);
  assert.match(text, /✗ 建置  dotnet build -warnaserror（結束碼 1）/);
  assert.ok(text.includes('第 30 行') && !text.includes('第 10 行'));
  assert.match(text, /✗ 靜態檢查  找不到指令 ruff，請確認已安裝對應的開發工具/);
  assert.match(text, /結果：3 項未通過、1 項已核准、1 個過期例外；檢查 214 個檔案、略過 2 個、依賴檢查未支援 3 個\n$/);
  assert.ok(formatText({ report, color: true }).includes('\u001b[31m✗'));
});

test('設定錯誤時列出每個路徑並說明未執行檢查', () => {
  const report = buildReport({ result: { ...result(), conventions: null, configErrors: [{ path: 'naming[1].pattern', message: '不是合法的正規式' }] }, commands: [], mode: 'changed', toolVersion: '1.0.0' });
  const text = formatText({ report, color: false });
  assert.match(text, /^studio check：規範設定錯誤（studio 1\.0\.0，只檢查變動檔案）/);
  assert.match(text, /✗ 設定  naming\[1\]\.pattern\n {4}不是合法的正規式/);
  assert.match(text, /結果：規範設定有 1 個錯誤，未執行檢查\n$/);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-report.test.ts`
Expected: FAIL，找不到 `report` 模組。

- [ ] **Step 3: 實作 `report.ts`**

`packages/studio-kit/src/report.ts`：

```ts
/** @file 把引擎結果與外部指令結果組成報告，並輸出文字或 JSON；純函式，不讀寫檔案。 */
import type { EngineResult } from './engine';
import type { Finding, Skipped } from './types';
import type { ConfigError, RuleId } from './validation';

/** 報告中略過清單的上限，避免大型專案輸出過長。 */
const maxSkipped = 300;
/** 失敗指令在文字輸出顯示的末尾行數；JSON 保留 50 行。 */
const textTailLines = 20;
/** 訊息與輸出內容的縮排。 */
const indent = '    ';

/** 一個外部檢查指令的執行結果。 */
export interface CommandResult {
  /** conventions 中的指令代號。 */ id: string;
  /** 顯示名稱。 */ name: string;
  /** 實際執行的指令。 */ run: string;
  /** 執行狀態；not-found 與一般失敗分開，提示安裝開發工具。 */ status: 'passed' | 'failed' | 'not-found' | 'timeout';
  /** 子程序結束碼；無法啟動或被訊號終止時為 null。 */ exitCode: number | null;
  /** 執行時間（毫秒）。 */ durationMs: number;
  /** 合併 stdout 與 stderr 的最後 50 行。 */ outputTail: string;
}

/** studio check 的完整報告；--json 直接輸出此物件。 */
export interface CheckReport {
  /** 工具版本。 */ tool: { version: string };
  /** 規範名稱與版本；設定錯誤時為 null。 */ conventions: { name: string; version: string } | null;
  /** 完整檢查或只檢查變動檔案。 */ mode: 'full' | 'changed';
  /** 結束碼為 0 時為 true。 */ ok: boolean;
  /** 規範或 lock 設定錯誤。 */ configErrors: ConfigError[];
  /** 規範問題，含已核准的例外。 */ findings: Finding[];
  /** 外部檢查指令結果。 */ commands: CommandResult[];
  /** 無法檢查的檔案，最多 300 筆。 */ skipped: Skipped[];
  /** 已無對應問題的例外。 */ staleExceptions: Array<{ rule: RuleId; path: string }>;
  /** 補充說明，例如未使用 git 或略過某項檢查。 */ notes: string[];
  /** 統計數字。 */ summary: EngineResult['summary'];
}

/** 規則在輸出中的中文名稱。 */
export const ruleLabels: Record<RuleId, string> = {
  lock: '規範鎖定',
  required: '必要項目',
  naming: '命名',
  headers: '檔頭',
  content: '禁止寫法',
  boundaries: '依賴邊界',
  fixed: '固定檔',
  'tsx-duplicate-ui': '重複 UI',
};

/** 組成報告。 @param input 引擎結果、指令結果、模式與工具版本。 @returns 報告。 */
export function buildReport({ result, commands, mode, toolVersion }: { result: EngineResult; commands: CommandResult[]; mode: CheckReport['mode']; toolVersion: string }): CheckReport {
  const ok = result.configErrors.length === 0 && result.summary.failed === 0 && commands.every(command => command.status === 'passed');
  return {
    tool: { version: toolVersion },
    conventions: result.conventions ? { name: result.conventions.name, version: result.conventions.version } : null,
    mode,
    ok,
    configErrors: result.configErrors,
    findings: result.findings,
    commands,
    skipped: result.skipped.slice(0, maxSkipped),
    staleExceptions: result.staleExceptions,
    notes: result.notes,
    summary: result.summary,
  };
}

/** 依報告決定結束碼。 @param report 報告。 @returns 0 通過、1 有問題、2 設定錯誤。 */
export function exitCodeOf(report: CheckReport): 0 | 1 | 2 {
  if (report.configErrors.length) return 2;
  return report.ok ? 0 : 1;
}

/** 輸出給人與 AI 閱讀的文字報告。 @param input 報告與是否輸出色碼。 @returns 以換行結尾的文字。 */
export function formatText({ report, color }: { report: CheckReport; color: boolean }): string {
  const paint = (code: string) => (value: string) => (color ? `\u001b[${code}m${value}\u001b[0m` : value);
  const red = paint('31');
  const green = paint('32');
  const yellow = paint('33');
  const dim = paint('2');
  const lines: string[] = [];
  const title = report.conventions ? `${report.conventions.name} ${report.conventions.version}` : '規範設定錯誤';
  lines.push(`studio check：${title}（studio ${report.tool.version}${report.mode === 'changed' ? '，只檢查變動檔案' : ''}）`);

  for (const error of report.configErrors) lines.push(`${red('✗')} 設定  ${error.path}`, `${indent}${error.message}`);
  for (const finding of report.findings) {
    const where = finding.line ? `${finding.path}:${finding.line}` : finding.path;
    if (finding.exception) lines.push(`${dim('•')} 已核准  ${where} ${ruleLabels[finding.rule]}（${finding.exception.reason}／${finding.exception.approvedBy}）`);
    else lines.push(`${red('✗')} ${ruleLabels[finding.rule]}  ${where}`, `${indent}${finding.message}`);
  }
  for (const stale of report.staleExceptions) lines.push(`${yellow('!')} 過期例外  ${stale.path} ${ruleLabels[stale.rule]}：已無對應問題，請從 exceptions 移除`);
  for (const command of report.commands) {
    if (command.status === 'passed') lines.push(`${green('✓')} ${command.name}  ${command.run}（${(command.durationMs / 1000).toFixed(1)} 秒）`);
    else if (command.status === 'not-found') lines.push(`${red('✗')} ${command.name}  找不到指令 ${command.run.trim().split(/\s+/)[0]}，請確認已安裝對應的開發工具`);
    else if (command.status === 'timeout') lines.push(`${red('✗')} ${command.name}  ${command.run}（超過時間限制，已終止）`);
    else lines.push(`${red('✗')} ${command.name}  ${command.run}（結束碼 ${command.exitCode ?? '無'}）`);
    if (command.status !== 'passed' && command.status !== 'not-found' && command.outputTail) {
      lines.push(...command.outputTail.split('\n').slice(-textTailLines).map(line => indent + line));
    }
  }
  for (const note of report.notes) lines.push(`${dim('•')} ${note}`);

  if (report.configErrors.length) {
    lines.push(`結果：規範設定有 ${report.configErrors.length} 個錯誤，未執行檢查`);
  } else {
    const { summary } = report;
    const failedCommands = report.commands.filter(command => command.status !== 'passed').length;
    const unsupported = summary.unsupportedImports ? `、依賴檢查未支援 ${summary.unsupportedImports} 個` : '';
    lines.push(`結果：${summary.failed + failedCommands} 項未通過、${summary.excepted} 項已核准、${report.staleExceptions.length} 個過期例外；檢查 ${summary.files} 個檔案、略過 ${summary.skipped} 個${unsupported}`);
  }
  return lines.join('\n') + '\n';
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-report.test.ts && npm run check -w @workspace/studio-kit`
Expected: 4 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/report.ts tests/studio-kit-report.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入文字與 JSON 報告

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 9: 檔案系統、git 與外部指令

**Files:**
- Create: `packages/studio-kit/src/files.ts`
- Create: `packages/studio-kit/src/commands.ts`
- Test: `tests/studio-kit-host.test.ts`

**Interfaces:**
- Consumes: `ReadResult`、`Skipped`、`TypeScriptApi`（Task 1）；`Command`（Task 1）；`CommandResult`（Task 8）
- Produces:
  - `files.ts`：`maxFileBytes`、`defaultExcludes`、`findRoot({ start, explicit }: { start: string; explicit?: string }): string | null`、`interface FileListing { files: string[]; skipped: Skipped[]; git: boolean }`、`listFiles({ root }: { root: string }): FileListing`、`createReader({ root }: { root: string }): (path: string) => ReadResult`、`changedFiles({ root }: { root: string }): string[] | 'no-git' | 'all'`、`typeScriptLoader({ root }: { root: string }): (directories: string[]) => TypeScriptApi | null`
  - `commands.ts`：`tail({ text, lines }: { text: string; lines: number }): string`、`runCommand({ command, root }: { command: Command; root: string }): Promise<CommandResult>`、`runCommands({ commands, root, changedMode }: { commands: readonly Command[]; root: string; changedMode: boolean }): Promise<CommandResult[]>`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-host.test.ts`：

```ts
/** @file 驗證檔案系統與外部指令外殼：根目錄搜尋、git 與走訪兩種列檔、略過連結與大型檔、變動清單、指令成功、失敗、找不到與逾時。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { runCommand, runCommands, tail } from '../packages/studio-kit/src/commands';
import { changedFiles, createReader, findRoot, listFiles } from '../packages/studio-kit/src/files';
import type { Command } from '../packages/studio-kit/src/validation';

/** 測試結束時刪除的暫存資料夾。 */
const temps: string[] = [];
after(async () => { await Promise.all(temps.map(path => rm(path, { recursive: true, force: true }))); });

/** 建立暫存資料夾並寫入檔案。 @param files 路徑與內容。 @returns 資料夾路徑。 */
async function folder(files: Record<string, string | Buffer>) {
  const root = await mkdtemp(join(tmpdir(), 'studio-host-'));
  temps.push(root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}
/** 以固定身分執行 git，避免依賴本機 git 設定。 @param input 工作目錄與參數。 */
function git({ cwd, args }: { cwd: string; args: string[] }) {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
}
/** 測試用指令，補齊 schema 預設值。 @param override 欄位。 @returns 指令設定。 */
function command(override: Partial<Command> & { run: string }): Command {
  return { id: 'cmd', name: '指令', timeoutSeconds: 600, changed: false, ...override };
}
/** 目前的 Node 執行檔，避免依賴 PATH。 */
const node = JSON.stringify(process.execPath);

test('從子資料夾往上找規範檔；--root 指向沒有規範的資料夾回傳 null', async () => {
  const root = await folder({ '.studio/conventions.json': '{}', 'a/b/c.txt': '' });
  assert.equal(findRoot({ start: join(root, 'a/b') }), root);
  assert.equal(findRoot({ start: tmpdir(), explicit: root }), root);
  assert.equal(findRoot({ start: root, explicit: 'a' }), null);
});

test('沒有 git 時走訪資料夾並套用預設排除，符號連結與超過 1 MiB 的檔案列入略過', async () => {
  const root = await folder({ 'src/a.ts': '', 'node_modules/x/index.js': '', 'src/bin/Debug/a.dll': '', 'big.txt': Buffer.alloc(1024 * 1024 + 1) });
  await symlink(join(root, 'src/a.ts'), join(root, 'link.ts'));
  const listing = listFiles({ root });
  assert.equal(listing.git, false);
  assert.deepEqual(listing.files, ['src/a.ts']);
  assert.deepEqual(listing.skipped, [{ path: 'big.txt', reason: '超過 1 MiB' }, { path: 'link.ts', reason: '符號連結' }]);
});

test('有 git 時遵守 .gitignore 並包含未追蹤檔案；讀到 NUL 位元組視為二進位檔', async () => {
  const root = await folder({ '.gitignore': 'ignored.txt\n', 'ignored.txt': '', 'tracked.txt': '', 'image.bin': Buffer.from([1, 0, 2]) });
  git({ cwd: root, args: ['init', '-q'] });
  const listing = listFiles({ root });
  assert.equal(listing.git, true);
  assert.deepEqual(listing.files, ['.gitignore', 'image.bin', 'tracked.txt']);
  const read = createReader({ root });
  assert.deepEqual(read('tracked.txt'), { text: '' });
  assert.deepEqual(read('image.bin'), { skip: '含有二進位內容' });
});

test('變動清單：沒有 git、尚無 HEAD、已有提交三種情況', async () => {
  const root = await folder({ 'a.txt': '1', 'b.txt': '1' });
  assert.equal(changedFiles({ root }), 'no-git');
  git({ cwd: root, args: ['init', '-q'] });
  assert.equal(changedFiles({ root }), 'all');
  git({ cwd: root, args: ['add', '-A'] });
  git({ cwd: root, args: ['commit', '-qm', 'init'] });
  await writeFile(join(root, 'a.txt'), '2');
  await writeFile(join(root, 'c.txt'), '');
  assert.deepEqual(changedFiles({ root }), ['a.txt', 'c.txt']);
});

test('tail 只保留最後幾行', () => {
  assert.equal(tail({ text: 'a\nb\nc\n\n', lines: 2 }), 'b\nc');
});

test('外部指令回報成功、失敗、找不到、逾時，並在 cwd 執行', async () => {
  const root = await folder({ 'sub/.keep': '' });
  assert.equal((await runCommand({ command: command({ run: `${node} -e "process.exit(0)"` }), root })).status, 'passed');
  const failed = await runCommand({ command: command({ run: `${node} -e "console.log('建置失敗'); process.exit(3)"` }), root });
  assert.deepEqual([failed.status, failed.exitCode], ['failed', 3]);
  assert.match(failed.outputTail, /建置失敗/);
  assert.equal((await runCommand({ command: command({ run: 'studio-kit-no-such-command' }), root })).status, 'not-found');
  const slow = await runCommand({ command: command({ run: `${node} -e "setTimeout(() => {}, 30000)"`, timeoutSeconds: 1 }), root });
  assert.equal(slow.status, 'timeout');
  assert.ok(slow.durationMs < 10000);
  const cwd = await runCommand({ command: command({ run: `${node} -e "process.stdout.write(process.cwd())"`, cwd: 'sub' }), root });
  assert.ok(cwd.outputTail.endsWith('sub'));
});

test('--changed 模式只執行標記 changed 的指令', async () => {
  const root = await folder({});
  const commands = [command({ id: 'quick', run: `${node} -e "0"`, changed: true }), command({ id: 'full', run: `${node} -e "0"` })];
  assert.deepEqual((await runCommands({ commands, root, changedMode: true })).map(result => result.id), ['quick']);
  assert.deepEqual((await runCommands({ commands, root, changedMode: false })).map(result => result.id), ['quick', 'full']);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-host.test.ts`
Expected: FAIL，找不到 `commands` 模組。

- [ ] **Step 3: 實作 `files.ts`**

`packages/studio-kit/src/files.ts`：

```ts
/** @file 找專案根目錄、列出與讀取專案檔案、取得 git 變動清單、從專案載入 TypeScript；只讀取，不寫入任何檔案。 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import type { ReadResult, Skipped, TypeScriptApi } from './types';

/** 超過此大小的檔案不檢查，避免把產物或資料檔讀進記憶體。 */
export const maxFileBytes = 1024 * 1024;
/** 沒有 git 時走訪資料夾預設排除的資料夾名稱（任何層級）。 */
export const defaultExcludes = ['.git', 'node_modules', 'bin', 'obj', 'dist', 'build', '.venv', '__pycache__', '.astro'];

/** 專案檔案清單。 */
export interface FileListing {
  /** 可檢查的檔案，POSIX 相對路徑並排序。 */ files: string[];
  /** 符號連結或過大的檔案。 */ skipped: Skipped[];
  /** 是否以 git 列檔；false 代表改為走訪資料夾。 */ git: boolean;
}

/** 從 start 往上找第一個含 .studio/conventions.json 的資料夾；有 explicit 時只檢查該資料夾。 @param input 起點與 --root 參數。 @returns 專案根目錄或 null。 */
export function findRoot({ start, explicit }: { start: string; explicit?: string }): string | null {
  const hasConventions = (path: string) => existsSync(join(path, '.studio', 'conventions.json'));
  if (explicit) {
    const root = resolve(start, explicit);
    return hasConventions(root) ? root : null;
  }
  let current = resolve(start);
  for (;;) {
    if (hasConventions(current)) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/** 在專案根目錄執行 git；沒有安裝 git、不是 repo 或指令失敗時回傳 null。 @param input 根目錄與參數。 @returns 標準輸出。 */
function git({ root, args }: { root: string; args: string[] }): Buffer | null {
  try {
    return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 });
  } catch {
    return null;
  }
}

/** 拆開 git -z 輸出。 @param output git 輸出。 @returns 路徑清單。 */
const splitNul = (output: Buffer) => output.toString('utf8').split('\0').filter(Boolean);

/** 沒有 git 時遞迴走訪，略過預設排除的資料夾；符號連結也列出，由 listFiles 判定為略過。 @param root 專案根目錄。 @returns 相對路徑。 */
function walk(root: string): string[] {
  const result: string[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = directory ? `${directory}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!defaultExcludes.includes(entry.name)) visit(path);
      } else {
        result.push(path);
      }
    }
  };
  visit('');
  return result;
}

/** 列出專案檔案：有 git 時遵守 .gitignore 並包含未追蹤檔案，否則走訪資料夾。 @param input 專案根目錄。 @returns 檔案清單。 */
export function listFiles({ root }: { root: string }): FileListing {
  const listed = git({ root, args: ['ls-files', '--cached', '--others', '--exclude-standard', '-z'] });
  const candidates = listed ? [...new Set(splitNul(listed))] : walk(root);
  const files: string[] = [];
  const skipped: Skipped[] = [];
  for (const path of candidates.sort()) {
    let info;
    try {
      info = lstatSync(join(root, path));
    } catch {
      continue;
    }
    if (info.isSymbolicLink()) skipped.push({ path, reason: '符號連結' });
    else if (!info.isFile()) continue;
    else if (info.size > maxFileBytes) skipped.push({ path, reason: '超過 1 MiB' });
    else files.push(path);
  }
  return { files, skipped, git: listed !== null };
}

/** 建立讀檔函式；含 NUL 位元組的檔案視為二進位檔略過。 @param input 專案根目錄。 @returns 讀檔函式。 */
export function createReader({ root }: { root: string }): (path: string) => ReadResult {
  return path => {
    let buffer: Buffer;
    try {
      buffer = readFileSync(join(root, path));
    } catch {
      return { skip: '無法讀取' };
    }
    if (buffer.includes(0)) return { skip: '含有二進位內容' };
    return { text: buffer.toString('utf8') };
  };
}

/** 取得相對於專案根目錄的變動檔案：git diff HEAD 加上未追蹤檔案。 @param input 專案根目錄。 @returns 變動清單；no-git 表示不是 git repo，all 表示尚無 HEAD、視為全部檔案。 */
export function changedFiles({ root }: { root: string }): string[] | 'no-git' | 'all' {
  if (!git({ root, args: ['rev-parse', '--is-inside-work-tree'] })) return 'no-git';
  if (!git({ root, args: ['rev-parse', '--verify', '--quiet', 'HEAD'] })) return 'all';
  const diff = git({ root, args: ['diff', '--name-only', '--relative', '-z', 'HEAD'] });
  const untracked = git({ root, args: ['ls-files', '--others', '--exclude-standard', '-z'] });
  return [...new Set([...(diff ? splitNul(diff) : []), ...(untracked ? splitNul(untracked) : [])])].sort();
}

/** 建立從使用者專案載入 TypeScript 的函式，依序嘗試傳入的專案相對資料夾。 @param input 專案根目錄。 @returns 載入函式。 */
export function typeScriptLoader({ root }: { root: string }): (directories: string[]) => TypeScriptApi | null {
  return directories => {
    for (const directory of directories) {
      try {
        return createRequire(join(root, directory, 'noop.js'))('typescript') as TypeScriptApi;
      } catch {
        // 這個位置找不到，繼續嘗試下一個。
      }
    }
    return null;
  };
}
```

- [ ] **Step 4: 實作 `commands.ts`**

`packages/studio-kit/src/commands.ts`：

```ts
/** @file 執行規範宣告的外部檢查指令（eslint、dotnet format、ruff 等）；只收集輸出，逾時會終止整個子程序樹。 */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import type { CommandResult } from './report';
import type { Command } from './validation';

/** JSON 報告保留的輸出末尾行數。 */
export const tailLines = 50;
/** 每個指令保留的輸出字元上限，避免大量輸出占滿記憶體。 */
const maxOutput = 256 * 1024;

/** 只保留文字的最後幾行，去掉結尾空白。 @param input 文字與行數。 @returns 末尾文字。 */
export function tail({ text, lines }: { text: string; lines: number }): string {
  return text.replace(/\s+$/, '').split(/\r?\n/).slice(-lines).join('\n');
}

/** 終止子程序及其衍生的所有程序。 @param pid shell 程序代號。 */
function killTree(pid: number) {
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // 程序已結束。
  }
}

/** 以作業系統預設 shell 執行一個指令。 @param input 指令設定與專案根目錄。 @returns 執行結果。 */
export function runCommand({ command, root }: { command: Command; root: string }): Promise<CommandResult> {
  const started = performance.now();
  return new Promise(done => {
    let output = '';
    let timedOut = false;
    let settled = false;
    const child = spawn(command.run, {
      cwd: resolve(root, command.cwd ?? '.'),
      shell: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const collect = (chunk: Buffer) => { output = (output + chunk.toString('utf8')).slice(-maxOutput); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) killTree(child.pid);
    }, command.timeoutSeconds * 1000);
    const finish = ({ status, exitCode }: { status: CommandResult['status']; exitCode: number | null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done({ id: command.id, name: command.name, run: command.run, status, exitCode, durationMs: Math.round(performance.now() - started), outputTail: tail({ text: output, lines: tailLines }) });
    };
    child.on('error', () => finish({ status: 'not-found', exitCode: null }));
    child.on('close', code => {
      if (timedOut) finish({ status: 'timeout', exitCode: code });
      else if (code === 0) finish({ status: 'passed', exitCode: 0 });
      else if (code === 127 || code === 9009) finish({ status: 'not-found', exitCode: code });
      else finish({ status: 'failed', exitCode: code });
    });
  });
}

/** 依序執行指令；--changed 模式只執行標記 changed 的項目。 @param input 指令清單、專案根目錄與模式。 @returns 每個指令的結果。 */
export async function runCommands({ commands, root, changedMode }: { commands: readonly Command[]; root: string; changedMode: boolean }): Promise<CommandResult[]> {
  const results: CommandResult[] = [];
  for (const command of commands) {
    if (!changedMode || command.changed) results.push(await runCommand({ command, root }));
  }
  return results;
}
```

- [ ] **Step 5: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-host.test.ts && npm run check -w @workspace/studio-kit`
Expected: 7 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 6: Commit**

```bash
git add packages/studio-kit/src/files.ts packages/studio-kit/src/commands.ts tests/studio-kit-host.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入列檔、git 變動清單與外部指令執行

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 10: CLI、打包與端對端測試

**Files:**
- Create: `packages/studio-kit/src/cli.ts`
- Create: `packages/studio-kit/src/bin.ts`
- Create: `packages/studio-kit/build.mjs`
- Test: `tests/studio-kit-cli.test.ts`

**Interfaces:**
- Consumes: Task 1–9 的全部匯出
- Produces:
  - `interface CliOptions { command: 'check' | 'lock' | 'version' | 'help'; changed: boolean; json: boolean; commands: boolean; debug: boolean; root?: string }`
  - `interface CliIo { cwd: string; stdout: (text: string) => void; stderr: (text: string) => void; color: boolean }`
  - `parseArgs(argv: readonly string[]): CliOptions | { error: string }`
  - `main({ argv, io }: { argv: readonly string[]; io: CliIo }): Promise<number>`
  - `build.mjs`：`buildStudio({ outfile }?: { outfile?: string }): Promise<{ outfile: string; version: string }>`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-cli.test.ts`：

```ts
/** @file 打包 studio.mjs 後在暫存資料夾實際執行，驗證結束碼、文字與 JSON 輸出、lock、--changed、--root 與外部指令。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildStudio } from '../packages/studio-kit/build.mjs';

/** 打包後的 CLI 路徑。 */
let studio = '';
/** 測試結束時刪除的暫存資料夾。 */
const temps: string[] = [];
/** 目前的 Node 執行檔，避免依賴 PATH。 */
const node = JSON.stringify(process.execPath);
/** 最小規範，各測試覆寫需要的欄位。 */
const base = { schemaVersion: 1, name: 'demo', version: '1.0.0' };

before(async () => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-build-'));
  temps.push(directory);
  studio = (await buildStudio({ outfile: join(directory, 'studio.mjs') })).outfile;
});
after(async () => { await Promise.all(temps.map(path => rm(path, { recursive: true, force: true }))); });

/** 建立暫存專案；conventions 寫到 .studio/conventions.json。 @param input 規範欄位與其他檔案。 @returns 專案根目錄。 */
async function project({ conventions, files = {} }: { conventions: Record<string, unknown>; files?: Record<string, string> }) {
  const root = await mkdtemp(join(tmpdir(), 'studio-cli-'));
  temps.push(root);
  const all = { '.studio/conventions.json': JSON.stringify({ ...base, ...conventions }, null, 2), ...files };
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}
/** 執行打包後的 CLI，關閉色彩以便比對文字。 @param input 工作目錄與參數。 @returns 結束碼與輸出。 */
function cli({ cwd, args }: { cwd: string; args: string[] }) {
  const result = spawnSync(process.execPath, [studio, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
/** 執行 check --json 並解析報告。 @param input 工作目錄與額外參數。 @returns 結束碼與報告。 */
function checkJson({ cwd, args = [] }: { cwd: string; args?: string[] }) {
  const result = cli({ cwd, args: ['check', '--json', ...args] });
  return { status: result.status, report: JSON.parse(result.stdout) };
}
/** 以固定身分執行 git。 @param input 工作目錄與參數。 */
function git({ cwd, args }: { cwd: string; args: string[] }) {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
}

test('--version 輸出套件版本，打包檔頭註明工具版本', async () => {
  const { version } = JSON.parse(await readFile('packages/studio-kit/package.json', 'utf8'));
  const result = cli({ cwd: tmpdir(), args: ['--version'] });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), version);
  const [shebang, header] = readFileSync(studio, 'utf8').split('\n');
  assert.equal(shebang, '#!/usr/bin/env node');
  assert.ok(header.includes(`studio ${version}`));
});

test('找不到規範、未知參數與規範設定錯誤都以結束碼 2 結束，設定錯誤時不執行指令', async () => {
  const empty = await mkdtemp(join(tmpdir(), 'studio-empty-'));
  temps.push(empty);
  const missing = cli({ cwd: empty, args: ['check'] });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /找不到 \.studio\/conventions\.json/);
  const unknown = cli({ cwd: empty, args: ['check', '--fast'] });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /不認得的參數 --fast/);
  const root = await project({ conventions: { naming: [{ include: 'src/**' }], commands: [{ id: 'never', name: '不應執行', run: `${node} -e "process.exit(1)"` }] } });
  const { status, report } = checkJson({ cwd: root });
  assert.equal(status, 2);
  assert.deepEqual(report.commands, []);
  assert.ok(report.configErrors.some((error: { path: string }) => error.path === 'naming[0].style'));
});

test('lock 後檢查通過；從子資料夾執行也會找到根目錄', async () => {
  const root = await project({
    conventions: { fixed: ['.editorconfig'], naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }] },
    files: { '.editorconfig': 'root = true\n', 'src/order-list.ts': '' },
  });
  const locked = cli({ cwd: root, args: ['lock'] });
  assert.equal(locked.status, 0);
  assert.match(locked.stdout, /已更新 \.studio\/lock\.json/);
  const lock = JSON.parse(await readFile(join(root, '.studio/lock.json'), 'utf8'));
  assert.deepEqual(Object.keys(lock.fixed), ['.editorconfig']);
  const result = cli({ cwd: join(root, 'src'), args: ['check'] });
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /結果：0 項未通過、0 項已核准、0 個過期例外；檢查 2 個檔案、略過 0 個/);
  assert.match(result.stdout, /未使用 git/);
});

test('未 lock、修改固定檔、lock 後修改規範都會回報', async () => {
  const root = await project({ conventions: { fixed: ['.editorconfig'] }, files: { '.editorconfig': 'root = true\n' } });
  const rules = (report: { findings: Array<{ rule: string; path: string }> }) => report.findings.map(finding => [finding.rule, finding.path]);
  let { status, report } = checkJson({ cwd: root });
  assert.equal(status, 1);
  assert.deepEqual(rules(report), [['lock', '.studio/lock.json']]);
  cli({ cwd: root, args: ['lock'] });
  await writeFile(join(root, '.editorconfig'), 'root = false\n');
  ({ status, report } = checkJson({ cwd: root }));
  assert.deepEqual(rules(report), [['fixed', '.editorconfig']]);
  await writeFile(join(root, '.studio/conventions.json'), JSON.stringify({ ...base, fixed: [] }));
  ({ status, report } = checkJson({ cwd: root }));
  assert.equal(status, 1);
  assert.deepEqual(rules(report), [['lock', '.studio/conventions.json']]);
});

test('固定檔不存在時拒絕產生 lock', async () => {
  const root = await project({ conventions: { fixed: ['.editorconfig', 'missing.txt'] }, files: { '.editorconfig': '' } });
  const result = cli({ cwd: root, args: ['lock'] });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /missing\.txt/);
  assert.equal(existsSync(join(root, '.studio/lock.json')), false);
});

test('外部指令回報成功、失敗、找不到與逾時；--no-commands 略過', async () => {
  const root = await project({ conventions: { commands: [
    { id: 'ok', name: '成功', run: `${node} -e "process.exit(0)"` },
    { id: 'bad', name: '失敗', run: `${node} -e "console.log('建置失敗'); process.exit(3)"` },
    { id: 'missing', name: '不存在', run: 'studio-kit-no-such-command' },
    { id: 'slow', name: '逾時', run: `${node} -e "setTimeout(() => {}, 30000)"`, timeoutSeconds: 1 },
  ] } });
  cli({ cwd: root, args: ['lock'] });
  const { status, report } = checkJson({ cwd: root });
  assert.equal(status, 1);
  assert.deepEqual(report.commands.map((command: { id: string; status: string }) => [command.id, command.status]), [['ok', 'passed'], ['bad', 'failed'], ['missing', 'not-found'], ['slow', 'timeout']]);
  assert.equal(report.commands[1].exitCode, 3);
  assert.match(report.commands[1].outputTail, /建置失敗/);
  assert.match(cli({ cwd: root, args: ['check', '--no-commands'] }).stdout, /結果：0 項未通過/);
  const skipped = checkJson({ cwd: root, args: ['--no-commands'] });
  assert.equal(skipped.status, 0);
  assert.deepEqual(skipped.report.commands, []);
});

test('--changed 只檢查 git 變動檔案並只執行標記 changed 的指令；沒有 git 時結束碼 2', async () => {
  const root = await project({
    conventions: {
      naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }],
      commands: [
        { id: 'quick', name: '快速', run: `${node} -e "process.exit(0)"`, changed: true },
        { id: 'full', name: '完整', run: `${node} -e "process.exit(0)"` },
      ],
    },
    files: { 'src/OldName.ts': '' },
  });
  cli({ cwd: root, args: ['lock'] });
  const noGit = cli({ cwd: root, args: ['check', '--changed'] });
  assert.equal(noGit.status, 2);
  assert.match(noGit.stderr, /需要 git/);
  git({ cwd: root, args: ['init', '-q'] });
  git({ cwd: root, args: ['add', '-A'] });
  git({ cwd: root, args: ['commit', '-qm', 'init'] });
  await writeFile(join(root, 'src/NewName.ts'), '');
  const { status, report } = checkJson({ cwd: root, args: ['--changed'] });
  assert.equal(status, 1);
  assert.equal(report.mode, 'changed');
  assert.deepEqual(report.findings.map((finding: { path: string }) => finding.path), ['src/NewName.ts']);
  assert.deepEqual(report.commands.map((command: { id: string }) => command.id), ['quick']);
  const full = checkJson({ cwd: root, args: ['--no-commands'] });
  assert.deepEqual(full.report.findings.map((finding: { path: string }) => finding.path), ['src/NewName.ts', 'src/OldName.ts']);
});

test('找不到 typescript 時略過重複 UI 檢查並說明原因；--root 可從其他位置指定專案', async () => {
  const root = await project({
    conventions: { adapters: { 'tsx-duplicate-ui': { include: ['web/**/*.tsx'] } } },
    files: { 'web/Page.tsx': 'export const P = () => <div />;\n' },
  });
  cli({ cwd: root, args: ['lock'] });
  const { status, report } = checkJson({ cwd: tmpdir(), args: ['--root', root] });
  assert.equal(status, 0);
  assert.ok(report.notes.some((note: string) => note.includes('typescript')));
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-cli.test.ts`
Expected: FAIL，找不到 `../packages/studio-kit/build.mjs`。

- [ ] **Step 3: 實作 `cli.ts`**

`packages/studio-kit/src/cli.ts`：

```ts
/** @file studio 指令列：解析參數、讀取規範、呼叫引擎與外部指令並輸出；除 studio lock 寫入 .studio/lock.json 外不寫任何檔案，錯誤訊息不含堆疊（--debug 除外）。 */
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCommands } from './commands';
import { checkProject } from './engine';
import { changedFiles, createReader, findRoot, listFiles, typeScriptLoader } from './files';
import { conventionsPath, createLock, lockPath } from './lock';
import { buildReport, exitCodeOf, formatText } from './report';
import { parseConventions } from './validation';
import { toolVersion } from './version';

/** 解析後的指令列參數。 */
export interface CliOptions {
  /** 要執行的子指令。 */ command: 'check' | 'lock' | 'version' | 'help';
  /** 只檢查 git 變動的檔案。 */ changed: boolean;
  /** 輸出 JSON 報告。 */ json: boolean;
  /** 是否執行規範宣告的外部指令。 */ commands: boolean;
  /** 工具錯誤時輸出堆疊。 */ debug: boolean;
  /** --root 指定的專案根目錄。 */ root?: string;
}

/** CLI 的輸入輸出，讓測試可以在同一個程序內執行。 */
export interface CliIo {
  /** 目前工作目錄，往上尋找專案根目錄的起點。 */ cwd: string;
  /** 寫出一般輸出。 */ stdout: (text: string) => void;
  /** 寫出錯誤訊息。 */ stderr: (text: string) => void;
  /** 是否輸出色碼。 */ color: boolean;
}

/** 說明文字，包含依賴檢查的已知限制。 */
export const helpText = `用法：node .studio/studio.mjs <指令> [選項]

指令：
  check            檢查專案是否符合 .studio/conventions.json
  lock             記錄規範檔與固定檔的雜湊（由負責人確認規範後執行）

選項：
  --changed        只檢查 git 變動的檔案
  --json           輸出 JSON 報告
  --no-commands    略過規範宣告的外部檢查指令
  --root <path>    指定專案根目錄
  --debug          工具發生錯誤時輸出堆疊
  --version        顯示工具版本

已知限制：C# 未經 using、直接寫完整命名空間的引用，以及以字串拼接的動態 import/require，不會被依賴檢查偵測。
`;

/** 子指令名稱。 */
const commandNames = ['check', 'lock', 'version', 'help'] as const;

/** 解析指令列參數；未知參數或指令回傳錯誤。 @param argv 不含 node 與腳本路徑的參數。 @returns 參數或錯誤。 */
export function parseArgs(argv: readonly string[]): CliOptions | { error: string } {
  const options: CliOptions = { command: 'help', changed: false, json: false, commands: true, debug: false };
  const rest = [...argv];
  let named: string | undefined;
  while (rest.length) {
    const arg = rest.shift() as string;
    if (arg === '--changed') options.changed = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--no-commands') options.commands = false;
    else if (arg === '--debug') options.debug = true;
    else if (arg === '--root') {
      const value = rest.shift();
      if (!value) return { error: '--root 需要指定路徑' };
      options.root = value;
    } else if (arg === '--version') named ??= 'version';
    else if (arg === '--help' || arg === '-h') named ??= 'help';
    else if (!arg.startsWith('-') && !named) named = arg;
    else return { error: `不認得的參數 ${arg}` };
  }
  const command = commandNames.find(name => name === (named ?? 'help'));
  if (!command) return { error: `不認得的指令 ${named}` };
  options.command = command;
  if (command !== 'check' && (options.changed || options.json || !options.commands)) return { error: '--changed、--json、--no-commands 只能搭配 check 使用' };
  return options;
}

/** 讀取可能不存在的檔案。 @param path 絕對路徑。 @returns 文字；不存在時為 null。 */
function readOptional(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** 執行 studio check。 @param input 專案根目錄、參數與輸入輸出。 @returns 結束碼。 */
async function runCheck({ root, options, io }: { root: string; options: CliOptions; io: CliIo }): Promise<number> {
  const conventionsText = readFileSync(join(root, conventionsPath), 'utf8');
  const listing = listFiles({ root });
  let changed: string[] | null = null;
  if (options.changed) {
    const result = changedFiles({ root });
    if (result === 'no-git') {
      io.stderr('--changed 需要 git，這個資料夾不是 git repo\n');
      return 2;
    }
    changed = result === 'all' ? listing.files : result;
  }
  const result = checkProject({
    conventionsText,
    lockText: readOptional(join(root, lockPath)),
    files: listing.files,
    skipped: listing.skipped,
    read: createReader({ root }),
    changed,
    loadTypeScript: typeScriptLoader({ root }),
  });
  if (!listing.git) result.notes.unshift('未使用 git，已走訪資料夾並套用預設排除清單');
  const commands = result.conventions && options.commands
    ? await runCommands({ commands: result.conventions.commands, root, changedMode: options.changed })
    : [];
  const report = buildReport({ result, commands, mode: options.changed ? 'changed' : 'full', toolVersion });
  io.stdout(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatText({ report, color: io.color }));
  return exitCodeOf(report);
}

/** 執行 studio lock：規範須合法、固定檔須存在，才寫入 .studio/lock.json。 @param input 專案根目錄與輸入輸出。 @returns 結束碼。 */
function runLock({ root, io }: { root: string; io: CliIo }): number {
  const conventionsText = readFileSync(join(root, conventionsPath), 'utf8');
  const parsed = parseConventions(conventionsText);
  if (!parsed.value) {
    io.stderr(`規範設定錯誤，未產生 lock：\n${parsed.errors.map(error => `  ${error.path}：${error.message}`).join('\n')}\n`);
    return 2;
  }
  const fixedTexts: Record<string, string> = {};
  const missing: string[] = [];
  for (const path of parsed.value.fixed) {
    try {
      if (!lstatSync(join(root, path)).isFile()) throw new Error('不是一般檔案');
      fixedTexts[path] = readFileSync(join(root, path), 'utf8');
    } catch {
      missing.push(path);
    }
  }
  if (missing.length) {
    io.stderr(`固定檔不存在，未產生 lock：\n${missing.map(path => `  ${path}`).join('\n')}\n`);
    return 2;
  }
  const lock = createLock({ conventionsText, fixedTexts, tool: toolVersion, now: new Date() });
  writeFileSync(join(root, lockPath), `${JSON.stringify(lock, null, 2)}\n`);
  io.stdout(`已更新 ${lockPath}：${parsed.value.name} ${parsed.value.version}，固定檔 ${Object.keys(lock.fixed).length} 個\n`);
  return 0;
}

/** CLI 入口。 @param input 參數與輸入輸出。 @returns 結束碼。 */
export async function main({ argv, io }: { argv: readonly string[]; io: CliIo }): Promise<number> {
  const options = parseArgs(argv);
  if ('error' in options) {
    io.stderr(`${options.error}\n\n${helpText}`);
    return 2;
  }
  if (options.command === 'version') {
    io.stdout(`${toolVersion}\n`);
    return 0;
  }
  if (options.command === 'help') {
    io.stdout(helpText);
    return 0;
  }
  try {
    const root = findRoot({ start: io.cwd, explicit: options.root });
    if (!root) {
      io.stderr('找不到 .studio/conventions.json，請在專案根目錄執行或使用 --root\n');
      return 2;
    }
    return options.command === 'lock' ? runLock({ root, io }) : await runCheck({ root, options, io });
  } catch (error) {
    io.stderr('studio 發生未預期的錯誤，請加上 --debug 重新執行以查看細節\n');
    if (options.debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    return 2;
  }
}
```

- [ ] **Step 4: 實作 `bin.ts` 與 `build.mjs`**

`packages/studio-kit/src/bin.ts`：

```ts
/** @file 打包後 studio.mjs 的進入點：先確認 Node 版本再載入 CLI；以 process.exitCode 結束，確保輸出完整寫出。 */
const major = Number(process.versions.node.split('.')[0]);
if (major < 24) {
  process.stderr.write(`studio 需要 Node.js 24 以上，目前是 ${process.versions.node}\n`);
  process.exitCode = 2;
} else {
  const { main } = await import('./cli');
  process.exitCode = await main({
    argv: process.argv.slice(2),
    io: {
      cwd: process.cwd(),
      stdout: text => { process.stdout.write(text); },
      stderr: text => { process.stderr.write(text); },
      color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR,
    },
  });
}

export {};
```

`packages/studio-kit/build.mjs`：

```js
/** @file 以 esbuild 把 studio-kit 打包成單一檔案 studio.mjs，執行時依賴全部打包在內；typescript 由使用者專案提供，不打包。 */
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** 套件資料夾。 */
const here = dirname(fileURLToPath(import.meta.url));

/** 打包 CLI；outfile 讓測試輸出到暫存資料夾。 @param {{ outfile?: string }} [options] 輸出位置。 @returns {Promise<{ outfile: string; version: string }>} 輸出位置與版本。 */
export async function buildStudio({ outfile = resolve(here, 'dist/studio.mjs') } = {}) {
  const { version } = JSON.parse(readFileSync(resolve(here, 'package.json'), 'utf8'));
  await build({
    entryPoints: [resolve(here, 'src/bin.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    external: ['typescript'],
    define: { STUDIO_VERSION: JSON.stringify(version) },
    legalComments: 'none',
    logLevel: 'warning',
    banner: {
      js: [
        '#!/usr/bin/env node',
        `// studio ${version}：專案規範檢查工具，由 Codex Project Studio 產生；請勿手動修改，升級時整個檔案替換。`,
        "import { createRequire as __studioCreateRequire } from 'node:module';",
        'const require = __studioCreateRequire(import.meta.url);',
      ].join('\n'),
    },
  });
  return { outfile, version };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await buildStudio();
```

- [ ] **Step 5: 執行測試、型別檢查與打包**

Run: `node --import tsx --test tests/studio-kit-cli.test.ts && npm run check -w @workspace/studio-kit && npm run build -w @workspace/studio-kit && node packages/studio-kit/dist/studio.mjs --version`
Expected: 8 個測試 PASS；`tsc` 無錯誤；最後輸出 `1.0.0`。

- [ ] **Step 6: Commit**

```bash
git add packages/studio-kit/src/cli.ts packages/studio-kit/src/bin.ts packages/studio-kit/build.mjs tests/studio-kit-cli.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 check 與 lock 指令及單檔打包

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 11: 範例專案與一致性測試

**Files:**
- Create: `tests/fixtures/studio-kit/astro-nestjs/conventions.json`
- Create: `tests/fixtures/studio-kit/aspnet-api/.studio/conventions.json`
- Create: `tests/fixtures/studio-kit/aspnet-api/AGENTS.md`
- Create: `tests/fixtures/studio-kit/aspnet-api/.editorconfig`
- Create: `tests/fixtures/studio-kit/aspnet-api/src/Api/Program.cs`
- Create: `tests/fixtures/studio-kit/aspnet-api/src/Api/Controllers/OrdersController.cs`
- Create: `tests/fixtures/studio-kit/aspnet-api/src/Api/Controllers/HealthCheck.cs`
- Create: `tests/fixtures/studio-kit/aspnet-api/src/Application/OrderService.cs`
- Create: `tests/fixtures/studio-kit/aspnet-api/src/Infrastructure/OrderRepository.cs`
- Create: `tests/fixtures/studio-kit/aspnet-api/tests/README.md`
- Test: `tests/studio-kit-fixtures.test.ts`

**Interfaces:**
- Consumes: `checkProject`（Task 7）、`listFiles`、`createReader`（Task 9）、`createLock`（Task 5）、`buildStudio`（Task 10）

- [ ] **Step 1: 寫 Astro + NestJS 轉寫規範**

`tests/fixtures/studio-kit/astro-nestjs/conventions.json`：

```json
{
  "schemaVersion": 1,
  "name": "astro-nestjs",
  "version": "1.1.0",
  "description": "Astro 公開網站加 NestJS API，由 blueprints/astro-nestjs 的 rules 轉寫",
  "ignore": ["architecture.blueprint.json", "generators/**"],
  "layers": {
    "api-controllers": { "include": "apps/api/src/**/*.controller.ts", "description": "HTTP 端點，只處理請求與回應" },
    "api-repositories": { "include": "**/*.repository.ts", "description": "資料存取" },
    "web": { "include": ["apps/web/src/**/*.ts", "apps/web/src/**/*.tsx"], "description": "前端畫面與呼叫 API 的工具" },
    "api": { "include": "apps/api/**", "description": "後端程式" }
  },
  "boundaries": [
    { "from": "api-controllers", "forbid": ["api-repositories"], "message": "Controller 只能透過 service 存取資料" },
    { "from": "web", "forbid": ["api"], "message": "前端不可直接引用後端程式，請透過 HTTP API" }
  ],
  "required": {
    "files": ["AGENTS.md", "package.json"],
    "directories": ["apps/api/src/modules", "apps/web/src/components", "apps/web/src/components/ui", "apps/web/src/pages", "tests"]
  },
  "naming": [
    { "include": "apps/api/src/**/*.ts", "style": "kebab-case" },
    { "include": "apps/web/src/components/**/*.tsx", "style": "PascalCase" },
    { "include": "apps/web/src/components/**/*.ts", "style": "camelCase" },
    { "include": "tests/**/*.mjs", "style": "kebab-case" }
  ],
  "headers": [
    { "include": "apps/**/*.{ts,tsx}", "pattern": "^/\\*\\* @file [^\\r\\n]+\\*/", "message": "第一行須有 @file 文件註解" },
    { "include": "tests/**/*.mjs", "pattern": "^/\\*\\* @file [^\\r\\n]+\\*/", "message": "第一行須有 @file 文件註解" }
  ],
  "content": [
    { "include": "apps/**/*.{ts,tsx}", "forbid": ":\\s*any\\b", "message": "請使用明確型別或 unknown" },
    { "include": "tests/**/*.mjs", "forbid": ":\\s*any\\b", "message": "請使用明確型別或 unknown" },
    { "include": "apps/**/*.{ts,tsx}", "forbid": "[ \\t]+$", "message": "移除行尾空白" },
    { "include": "tests/**/*.mjs", "forbid": "[ \\t]+$", "message": "移除行尾空白" }
  ],
  "fixed": [".editorconfig", ".prettierrc"],
  "adapters": { "tsx-duplicate-ui": { "include": ["apps/web/src/**/*.tsx"], "minRepeats": 3 } }
}
```

- [ ] **Step 2: 寫 ASP.NET Core 範例專案**

`tests/fixtures/studio-kit/aspnet-api/.studio/conventions.json`：

```json
{
  "schemaVersion": 1,
  "name": "aspnet-api",
  "version": "1.0.0",
  "description": "ASP.NET Core API 範例規範，測試跨語言檢查；外部指令以 node -e 模擬，不需安裝 .NET SDK",
  "layers": {
    "controllers": { "include": "src/Api/Controllers/**/*.cs", "modules": ["MyApp.Api.Controllers*"], "description": "HTTP 端點，只處理請求與回應" },
    "services": { "include": "src/Application/**/*.cs", "modules": ["MyApp.Application*"], "description": "業務規則" },
    "infrastructure": { "include": "src/Infrastructure/**/*.cs", "modules": ["MyApp.Infrastructure*"], "description": "資料存取與外部服務" }
  },
  "boundaries": [{ "from": "controllers", "forbid": ["infrastructure"], "message": "Controller 只能透過 service 取得資料" }],
  "required": { "files": ["AGENTS.md", "src/Api/Program.cs"], "directories": ["src/Application", "tests"] },
  "naming": [
    { "include": "src/Api/Controllers/**/*.cs", "pattern": "^[A-Z][A-Za-z0-9]*Controller$", "message": "Controller 檔名須為 PascalCase 並以 Controller 結尾" },
    { "include": "src/**/*.cs", "style": "PascalCase" }
  ],
  "headers": [{ "include": "src/**/*.cs", "pattern": "^/// <summary>", "message": "檔案開頭須有 XML 文件註解" }],
  "content": [{ "include": "src/**/*.cs", "forbid": "Console\\.WriteLine", "message": "請改用 ILogger" }],
  "fixed": [".editorconfig"],
  "commands": [
    { "id": "format", "name": "格式檢查", "run": "node -e \"process.exit(0)\"" },
    { "id": "build", "name": "建置", "run": "node -e \"process.exit(0)\"" }
  ],
  "exceptions": [{ "rule": "naming", "path": "src/Api/Controllers/HealthCheck.cs", "reason": "沿用既有監控路徑", "approvedBy": "工程主管" }]
}
```

`tests/fixtures/studio-kit/aspnet-api/AGENTS.md`：

```markdown
# 測試用 ASP.NET Core 專案

studio-kit 跨語言檢查的範例，只有文字檔，不需要 .NET SDK。
```

`tests/fixtures/studio-kit/aspnet-api/.editorconfig`：

```text
root = true

[*.cs]
indent_style = space
indent_size = 4
```

`tests/fixtures/studio-kit/aspnet-api/src/Api/Program.cs`：

```csharp
/// <summary>API 進入點。</summary>
using MyApp.Application;

var app = WebApplication.Create(args);
app.Run();
```

`tests/fixtures/studio-kit/aspnet-api/src/Api/Controllers/OrdersController.cs`：

```csharp
/// <summary>訂單 API，只透過 service 取得資料。</summary>
using MyApp.Application;

namespace MyApp.Api.Controllers;

public class OrdersController(OrderService service)
{
    // using MyApp.Infrastructure; 註解中的引用不算
    public string Get() => service.Describe();
}
```

`tests/fixtures/studio-kit/aspnet-api/src/Api/Controllers/HealthCheck.cs`：

```csharp
/// <summary>健康檢查端點，檔名沿用既有監控路徑。</summary>
namespace MyApp.Api.Controllers;

public class HealthCheck
{
    public string Get() => "ok";
}
```

`tests/fixtures/studio-kit/aspnet-api/src/Application/OrderService.cs`：

```csharp
/// <summary>訂單業務規則。</summary>
namespace MyApp.Application;

public class OrderService
{
    public string Describe() => "orders";
}
```

`tests/fixtures/studio-kit/aspnet-api/src/Infrastructure/OrderRepository.cs`：

```csharp
/// <summary>訂單資料存取。</summary>
namespace MyApp.Infrastructure.Data;

public class OrderRepository
{
    public string[] All() => [];
}
```

`tests/fixtures/studio-kit/aspnet-api/tests/README.md`：

```markdown
測試專案放在這個資料夾。
```

- [ ] **Step 3: 寫一致性測試**

`tests/studio-kit-fixtures.test.ts`：

```ts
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
```

- [ ] **Step 4: 執行測試**

Run: `node --import tsx --test tests/studio-kit-fixtures.test.ts`
Expected: 2 個測試 PASS。若 Astro 範例的 `clean.findings` 不為空，逐筆檢查是轉寫規範寫錯還是藍圖範例本身違規：轉寫錯誤就修正 `conventions.json`；藍圖違規代表現行 Studio 驗收也應回報，記錄後回報給使用者，不要為了通過測試修改藍圖範例。

- [ ] **Step 5: Commit**

```bash
git add tests/fixtures/studio-kit tests/studio-kit-fixtures.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 Astro + NestJS 與 ASP.NET Core 範例專案測試

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 12: 全面驗證

**Files:**
- 無新增；若驗證發現問題，在對應任務的檔案修正。

- [ ] **Step 1: 執行 repo 規定的三項驗證**

Run: `npm run check && npm run build && npm test`
Expected: 三項都成功；`npm test` 包含既有測試與全部 `tests/studio-kit-*.test.ts`，0 失敗。

- [ ] **Step 2: 確認打包檔可獨立執行**

```bash
SMOKE=$(mktemp -d) && mkdir -p "$SMOKE/.studio" && cp packages/studio-kit/dist/studio.mjs "$SMOKE/.studio/" && printf '{"schemaVersion":1,"name":"smoke","version":"1.0.0","required":{"files":["README.md"]}}' > "$SMOKE/.studio/conventions.json" && (cd "$SMOKE" && node .studio/studio.mjs lock && node .studio/studio.mjs check; echo "exit=$?"; ls -A "$SMOKE"); rm -rf "$SMOKE"
```

Expected: `lock` 成功；`check` 回報「必要項目 README.md 缺少規範要求的檔案」，`exit=1`；`ls` 只列出 `.studio`，沒有 `package.json` 或 `node_modules`。最後刪除暫存資料夾。

- [ ] **Step 3: 檢查工作區只多出本計畫的檔案**

Run: `git status --short packages tests/studio-kit-* tests/fixtures/studio-kit AGENTS.md package.json package-lock.json`
Expected: 全部已 commit（沒有輸出）。`packages/studio-kit/dist/` 被 `.gitignore` 的 `dist/` 排除。

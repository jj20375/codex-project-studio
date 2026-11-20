# studio-kit 子專案 3：`studio sync`、AI 規則文件與自動檢查 實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `studio sync` 依 `.studio/conventions.json` 與範本產生 AGENTS.md／CLAUDE.md 管理區塊、Claude Code hook、git pre-commit；`studio check` 偵測這些內容是否過期；`studio hook` 供 Claude Code 在編輯後與結束回合前自動檢查；`check --staged` 供 pre-commit 使用。

**Architecture:** 產生內容的模組（`agents-doc.ts`、`managed-block.ts`、`claude-settings.ts`、`git-hook.ts`、`sync.ts`）全是純函式；引擎以 `syncFindings` 做過期偵測。寫入沿用子專案 2 的 `applyPlan`。`cli.ts` 先拆出 `project-io.ts` 與 `new-command.ts`，再加入 `sync-command.ts`、`hook-command.ts`。

**Tech Stack:** Node.js 24、TypeScript 5.9（strict）、zod 4、node:test + tsx、esbuild。

**設計文件：** `docs/superpowers/specs/2026-11-20-studio-kit-sync-design.md`

## Global Constraints

- 執行任何 node/npm 指令前先 `export PATH=~/.nvm/versions/node/v24.15.0/bin:$PATH`。
- 目前在 `feat/studio-kit-sync` 分支（接在 `feat/studio-kit-new` 之後），不要切換分支。
- 每個檔案第一行 `/** @file <負責什麼、安全邊界> */`；每個 interface 欄位、匯出函式都有繁中 JSDoc，寫用途或原因。
- 函式參數超過一個時使用具名物件參數（`sort`、`map` 等內建回呼除外）。
- TypeScript `strict`，不用 `any`；外部輸入的格式驗證集中在 `validation.ts`。
- 所有使用者訊息為繁體中文，不輸出環境變數、秘密或專案以外的絕對路徑。
- 規範沒有 `sync` 欄位時，`sync` 不產生任何內容、`check` 不做過期偵測（既有專案不受影響）；`"sync": {}` 啟用 `agents`、`claude`、`claudeHooks`、`gitHook` 四項，各自預設 `true`。
- 管理區塊開始標記：`<!-- studio:begin 由 studio sync 產生，請勿手動修改；要調整請改 .studio/conventions.json 後執行 studio sync -->`；結束標記：`<!-- studio:end -->`。
- Claude Code hook 指令：`node "$CLAUDE_PROJECT_DIR/.studio/studio.mjs" hook claude-post-edit`（PostToolUse，matcher `Edit|Write|MultiEdit`）與 `node "$CLAUDE_PROJECT_DIR/.studio/studio.mjs" hook claude-stop`（Stop）。
- pre-commit 路徑 `.studio/hooks/pre-commit`（權限 755），`core.hooksPath` 設為 `.studio/hooks`。
- `sync` 結束碼：0 預覽／已寫入／已是最新（有「需要手動處理」仍為 0）；2 未核准、設定錯誤、參數錯誤、寫入失敗、git 設定失敗。`hook` 結束碼：0 通過、2 擋下並回饋、1 工具錯誤不擋。
- 每次 commit 只 `git add` 該任務列出的檔案；commit 訊息結尾加 `Co-Authored-By: <實作模型> <noreply@anthropic.com>`。
- 修改後須通過根目錄 `npm run check`、`npm run build`、`npm test`。

## 與設計文件的差異（實作時的細化）

- AGENTS.md 中的 glob、路徑與指令以反引號包住，避免 `**` 被 Markdown 當成粗體。
- 範本參數說明沿用 `new --list` 的格式；把該格式抽成 `new-report.ts` 的 `describeParam` 供兩處共用。
- `CliIo` 增加選填的 `readStdin`，供 hook 讀取 Claude Code 傳入的 JSON。
- `CliOptions`、`CliIo` 移到 `cli-types.ts`，`cli.ts` 再匯出，避免 `new-command.ts`／`sync-command.ts` 與 `cli.ts` 互相引用。
- pre-commit 逐位元組比對，不正規化 CRLF：CRLF 會讓 shebang 失效、git 無法執行，因此 CRLF 內容在 sync 列為更新、在 check 回報過期。
- core.hooksPath 未設定但 `.git/hooks` 已有非 `.sample` 的 hook（如 git-lfs 的 pre-push）時，sync 不設定 hooksPath，改列為需要手動處理並說明，因為設定後這些 hook 會停止執行。
- sync 目標是符號連結或非一般檔案時，check 回報「無法管理，請改為一般檔案或關閉該項」，而不是要求執行 sync；CLAUDE.md 是指向本專案 AGENTS.md 的符號連結時視為已滿足（Claude Code 會直接讀到 AGENTS.md）。檔案系統事實由 `files.ts` 的 `syncTargetInspector` 查詢，經 `CheckInput.syncTargetInfo` 注入引擎。
- Node 版本不足或 hook 參數錯誤時，`hook` 以結束碼 1（工具錯誤、不擋）結束，避免擋下每次編輯或讓 Stop 無限重試。

---

## 檔案結構

| 檔案 | 責任 |
|---|---|
| `packages/studio-kit/src/cli-types.ts` | `CliOptions`、`CliIo` 型別 |
| `packages/studio-kit/src/project-io.ts` | 共用讀檔與核准檢查：`readOptional`、`readRegularFile`、`pathExists`、`recipeIds`、`readRecipeFiles`、`approvalErrors` |
| `packages/studio-kit/src/new-command.ts` | 自 `cli.ts` 搬出的 `runList`、`executeNew`、`runNew` |
| `packages/studio-kit/src/validation.ts`（改） | `conventions.sync`、`RuleId` 加 `sync`、`parseClaudeHookInput` |
| `packages/studio-kit/src/agents-doc.ts` | `renderAgentsBody`、`renderClaudeBody` |
| `packages/studio-kit/src/managed-block.ts` | 標記、`renderBlock`、`applyManagedBlock`、`blockIsCurrent` |
| `packages/studio-kit/src/claude-settings.ts` | `studioHookEntries`、`isStudioEntry`、`mergeClaudeSettings`、`claudeSettingsIsCurrent` |
| `packages/studio-kit/src/git-hook.ts` | `preCommitPath`、`preCommitScript`、`studioHooksPath` |
| `packages/studio-kit/src/sync.ts` | `HooksPathState`、`planSync`、`syncFindings` |
| `packages/studio-kit/src/sync-report.ts` | `SyncReport`、`formatSyncText`、`exitCodeOfSync` |
| `packages/studio-kit/src/sync-command.ts` | `runSync` |
| `packages/studio-kit/src/hook-command.ts` | `hookNames`、`runHook` |
| `packages/studio-kit/src/recipes.ts`（改） | `loadAllRecipes` |
| `packages/studio-kit/src/new-report.ts`（改） | `describeParam` |
| `packages/studio-kit/src/engine.ts`（改） | `sync` 規則 |
| `packages/studio-kit/src/report.ts`（改） | `ruleLabels.sync` |
| `packages/studio-kit/src/files.ts`（改） | `stagedFiles`、`readHooksPath`、`setHooksPath` |
| `packages/studio-kit/src/cli.ts`（改） | 分派 `sync`、`hook`，`check --staged`，說明文字 |
| `packages/studio-kit/src/bin.ts`（改） | 提供 `readStdin` |

---

### Task 1: 把 `new` 流程與共用讀檔函式搬出 `cli.ts`

**Files:**
- Create: `packages/studio-kit/src/cli-types.ts`
- Create: `packages/studio-kit/src/project-io.ts`
- Create: `packages/studio-kit/src/new-command.ts`
- Modify: `packages/studio-kit/src/cli.ts`

**Interfaces:**
- Produces:
  - `cli-types.ts`：`interface CliOptions`、`interface CliIo`（內容與目前 `cli.ts` 相同，`CliIo` 另加 `/** 讀取標準輸入的全部內容；hook 讀取 Claude Code 傳入的 JSON。 */ readStdin?: () => string;`）
  - `project-io.ts`：`readOptional(path: string): string | null`、`readRegularFile({ root, path }): string | null`、`pathExists({ root, path }): boolean`、`recipeIds(files: readonly string[]): string[]`、`readRecipeFiles({ root, id, files }): Map<string, string>`、`approvalErrors({ root, conventionsText, listing }): ConfigError[]`
  - `new-command.ts`：`runNew({ root, options, io }: { root: string; options: CliOptions; io: CliIo }): number`
  - `cli.ts` 繼續匯出 `parseArgs`、`main`、`helpText`，並 `export type { CliOptions, CliIo } from './cli-types';`

這是純搬移，行為不變；既有測試就是驗證。

- [ ] **Step 1: 記錄搬移前的測試基準**

Run: `node --import tsx --test tests/studio-kit-*.test.ts 2>&1 | tail -8`
Expected: 全部 PASS，記下總數。

- [ ] **Step 2: 建立 `cli-types.ts`**

把 `cli.ts` 中 `CliOptions`、`CliIo` 兩個 interface（含 JSDoc）原封不動搬到新檔，檔頭為：

```ts
/** @file studio 指令列共用的型別：解析後的參數與輸入輸出介面；不含執行邏輯。 */
```

並在 `CliIo` 最後加入：

```ts
  /** 讀取標準輸入的全部內容；hook 讀取 Claude Code 傳入的 JSON。 */ readStdin?: () => string;
```

- [ ] **Step 3: 建立 `project-io.ts`**

檔頭：

```ts
/** @file 指令列共用的專案讀取：可能不存在的檔案、一般檔案、範本資料夾與規範核准檢查；只讀取，不寫入。 */
```

把 `cli.ts` 中的 `readOptional`、`recipeIds`、`readRecipeFiles`、`approvalErrors`、`readRegularFile`、`pathExists` 六個函式原封不動搬過來，每個都加上 `export`。需要的 import：

```ts
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createReader, type FileListing } from './files';
import { checkLock, lockPath, recipesDirectory } from './lock';
import { parseLock, type ConfigError } from './validation';
```

- [ ] **Step 4: 建立 `new-command.ts`**

檔頭：

```ts
/** @file studio new 子指令：確認核准、載入範本、解析參數、產生變更清單，加 --yes 時寫入並檢查；寫入只透過 applyPlan。 */
```

把 `cli.ts` 中的 `runList`、`executeNew`、`runNew` 原封不動搬過來，`runNew` 加上 `export`。需要的 import：

```ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyPlan } from './apply';
import type { CliIo, CliOptions } from './cli-types';
import { checkProject } from './engine';
import { createReader, listFiles, typeScriptLoader, type FileListing } from './files';
import { conventionsPath, lockPath } from './lock';
import { nameVariants } from './names';
import { emptyNewReport, exitCodeOfNew, formatNewText, formatRecipeList, newReportFromPlan, type NewReport, type RecipeListEntry } from './new-report';
import { approvalErrors, pathExists, readOptional, readRecipeFiles, readRegularFile, recipeIds } from './project-io';
import { loadRecipe, parseRecipeArgs, planRecipe, projectValues } from './recipes';
import { buildReport } from './report';
import { parseConventions, type ConfigError, type Conventions } from './validation';
import { toolVersion } from './version';
```

- [ ] **Step 5: 精簡 `cli.ts`**

刪除已搬走的兩個 interface 與八個函式，import 改為：

```ts
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CliIo, CliOptions } from './cli-types';
import { runCommands } from './commands';
import { checkProject } from './engine';
import { changedFiles, createReader, findRoot, listFiles, maxFileBytes, typeScriptLoader } from './files';
import { conventionsPath, createLock, lockPath, recipesDirectory } from './lock';
import { runNew } from './new-command';
import { readOptional } from './project-io';
import { buildReport, exitCodeOf, formatText } from './report';
import { parseConventions } from './validation';
import { toolVersion } from './version';

export type { CliIo, CliOptions } from './cli-types';
```

（若 `tsc` 指出某個 import 已不需要，移除它。）

- [ ] **Step 6: 執行測試與型別檢查**

Run: `npm run check -w @workspace/studio-kit && node --import tsx --test tests/studio-kit-*.test.ts 2>&1 | tail -8`
Expected: `tsc` 無錯誤；測試總數與 Step 1 相同且全部 PASS。

- [ ] **Step 7: Commit**

```bash
git add packages/studio-kit/src/cli-types.ts packages/studio-kit/src/project-io.ts packages/studio-kit/src/new-command.ts packages/studio-kit/src/cli.ts
git commit -m "$(cat <<'EOF'
studio-kit 把 new 流程與共用讀檔函式搬出 cli.ts

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: sync 設定、規則代號與 hook 輸入格式

**Files:**
- Modify: `packages/studio-kit/src/validation.ts`
- Modify: `packages/studio-kit/src/engine.ts`（`ruleOrder`）
- Modify: `packages/studio-kit/src/report.ts`（`ruleLabels`）
- Test: `tests/studio-kit-sync-validation.test.ts`

**Interfaces:**
- Produces:
  - `RuleId` 包含 `'sync'`；`ruleOrder` 為 `['lock', 'sync', 'required', 'naming', 'headers', 'content', 'boundaries', 'fixed', 'tsx-duplicate-ui']`；`ruleLabels.sync = 'AI 規則同步'`
  - `Conventions['sync']: { agents: boolean; claude: boolean; claudeHooks: boolean; gitHook: boolean } | undefined`、`type SyncSettings = NonNullable<Conventions['sync']>`
  - `type ClaudeHookInput = { cwd?: string; tool_input?: { file_path?: string }; stop_hook_active?: boolean }`、`parseClaudeHookInput(text: string): ClaudeHookInput | null`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-sync-validation.test.ts`：

```ts
/** @file 驗證 sync 設定、sync 規則代號與 Claude Code hook 輸入的解析。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ruleOrder } from '../packages/studio-kit/src/engine';
import { ruleLabels } from '../packages/studio-kit/src/report';
import { parseClaudeHookInput, parseConventions } from '../packages/studio-kit/src/validation';

/** 最小合法規範。 */
const base = { schemaVersion: 1, name: 'demo', version: '1.0.0' };
/** 以 JSON 字串解析規範。 @param value 規範內容。 @returns 解析結果。 */
const parse = (value: unknown) => parseConventions(JSON.stringify(value));

test('sync 欄位選填；宣告 {} 時四項預設開啟，可個別關閉，未知欄位是錯誤', () => {
  assert.equal(parse(base).value?.sync, undefined);
  assert.deepEqual(parse({ ...base, sync: {} }).value?.sync, { agents: true, claude: true, claudeHooks: true, gitHook: true });
  assert.deepEqual(parse({ ...base, sync: { claude: false } }).value?.sync, { agents: true, claude: false, claudeHooks: true, gitHook: true });
  assert.ok(parse({ ...base, sync: { bogus: true } }).errors.some(error => error.path.startsWith('sync')));
});

test('例外可以核准 sync 規則', () => {
  const { errors } = parse({ ...base, exceptions: [{ rule: 'sync', path: 'AGENTS.md', reason: '暫時手寫維護', approvedBy: '工程主管' }] });
  assert.deepEqual(errors, []);
});

test('Claude Code hook 輸入只取需要的欄位，格式錯誤回傳 null', () => {
  assert.deepEqual(
    parseClaudeHookInput('{"cwd":"/p","session_id":"s","tool_input":{"file_path":"a.ts","content":"x"}}'),
    { cwd: '/p', tool_input: { file_path: 'a.ts' } },
  );
  assert.deepEqual(parseClaudeHookInput('{"stop_hook_active":true}'), { stop_hook_active: true });
  assert.equal(parseClaudeHookInput('not json'), null);
  assert.equal(parseClaudeHookInput('[]'), null);
  assert.equal(parseClaudeHookInput('{"stop_hook_active":"yes"}'), null);
});

test('規則標籤與輸出順序包含 sync，排在 lock 之後', () => {
  assert.equal(ruleLabels.sync, 'AI 規則同步');
  assert.equal(ruleOrder.indexOf('sync'), 1);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-sync-validation.test.ts`
Expected: FAIL（`parseClaudeHookInput` 不存在）。

- [ ] **Step 3: 實作**

`validation.ts`：

1. `ruleIds` 在陣列最後加入 `'sync'`。
2. `conventionsSchema` 的 `variables` 欄位之後加入：

```ts
  sync: z.strictObject({
    agents: z.boolean().default(true),
    claude: z.boolean().default(true),
    claudeHooks: z.boolean().default(true),
    gitHook: z.boolean().default(true),
  }).optional(),
```

3. 在 `export type Lock = ...` 之後加入：

```ts
/** 已啟用的 sync 設定。 */
export type SyncSettings = NonNullable<Conventions['sync']>;
```

4. 在檔案最後加入：

```ts
/** Claude Code hook 從 stdin 傳入的 JSON；只取需要的欄位，其他欄位忽略。 */
const claudeHookInputSchema = z.object({
  cwd: z.string().optional(),
  tool_input: z.object({ file_path: z.string().optional() }).optional(),
  stop_hook_active: z.boolean().optional(),
});
/** hook 需要的輸入欄位。 */
export type ClaudeHookInput = z.output<typeof claudeHookInputSchema>;

/** 解析 Claude Code 傳入的 JSON；不是合法 JSON 或欄位型別錯誤時回傳 null。 @param text stdin 原文。 @returns 輸入或 null。 */
export function parseClaudeHookInput(text: string): ClaudeHookInput | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = claudeHookInputSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
```

`engine.ts`：`ruleOrder` 改為 `['lock', 'sync', 'required', 'naming', 'headers', 'content', 'boundaries', 'fixed', 'tsx-duplicate-ui']`。

`report.ts`：`ruleLabels` 在 `lock` 之後加入 `sync: 'AI 規則同步',`。

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-sync-validation.test.ts tests/studio-kit-validation.test.ts tests/studio-kit-engine.test.ts tests/studio-kit-report.test.ts && npm run check -w @workspace/studio-kit`
Expected: 全部 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/validation.ts packages/studio-kit/src/engine.ts packages/studio-kit/src/report.ts tests/studio-kit-sync-validation.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 sync 設定、sync 規則代號與 hook 輸入格式

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: AGENTS.md／CLAUDE.md 區塊內容與範本載入

**Files:**
- Create: `packages/studio-kit/src/agents-doc.ts`
- Modify: `packages/studio-kit/src/new-report.ts`（抽出 `describeParam`）
- Modify: `packages/studio-kit/src/recipes.ts`（加入 `loadAllRecipes`）
- Test: `tests/studio-kit-agents-doc.test.ts`

**Interfaces:**
- Consumes: `Conventions`、`Recipe`、`ConfigError`、`ParseResult`（validation.ts）；`loadRecipe`、`LoadedRecipe`（recipes.ts）；`recipesDirectory`（lock.ts）；`kebabFromCamel`（names.ts）
- Produces:
  - `describeParam({ key, param }: { key: string; param: RecipeParam }): string` — 例：`--with-tests / --no-with-tests（預設 true）產生測試`
  - `loadAllRecipes({ files, conventions }: { files: ReadonlyMap<string, string>; conventions: Conventions }): { recipes: LoadedRecipe[]; errors: ConfigError[] }` — `files` 鍵為專案相對路徑（`.studio/recipes/<id>/...`），依代號排序，錯誤路徑加 `<id>/` 前綴
  - `renderAgentsBody({ conventions, recipes }: { conventions: Conventions; recipes: readonly Recipe[] }): string`（不含標記、不含結尾換行）
  - `renderClaudeBody({ hooks }: { hooks: boolean }): string`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-agents-doc.test.ts`：

```ts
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

test('CLAUDE.md 區塊引用 AGENTS.md，hook 關閉時省略自動檢查說明', () => {
  assert.equal(renderClaudeBody({ hooks: true }), '@AGENTS.md\n\n- 編輯檔案後與結束回合前，studio 會自動檢查規範；被擋下時請依回報的問題修正後再繼續。');
  assert.equal(renderClaudeBody({ hooks: false }), '@AGENTS.md');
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
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-agents-doc.test.ts`
Expected: FAIL（找不到 `agents-doc` 模組）。

- [ ] **Step 3: 在 `new-report.ts` 抽出 `describeParam`**

import 加入 `type RecipeParam`（自 `./validation`）。在 `formatRecipeList` 之前加入：

```ts
/** 範本參數的一行說明，new --list 與 AGENTS.md 共用。 @param input 參數代號與定義。 @returns 例如「--with-tests / --no-with-tests（預設 true）產生測試」。 */
export function describeParam({ key, param }: { key: string; param: RecipeParam }): string {
  const flag = `--${kebabFromCamel(key)}`;
  const usage = param.type === 'boolean' ? `${flag} / --no-${kebabFromCamel(key)}` : param.type === 'enum' ? `${flag} ${param.values.join('|')}` : `${flag} <值>`;
  const fallback = param.type === 'string' && param.default === undefined ? '必填' : `預設 ${String(param.default)}`;
  return `${usage}（${fallback}）${param.description}`;
}
```

並把 `formatRecipeList` 內的參數迴圈改為：

```ts
    for (const [key, param] of Object.entries(entry.params)) lines.push(`${indent}${describeParam({ key, param })}`);
```

- [ ] **Step 4: 在 `recipes.ts` 加入 `loadAllRecipes`**

import 加入 `import { recipesDirectory } from './lock';`。在 `loadRecipe` 之後加入：

```ts
/** 從專案檔案載入全部範本：依資料夾分組、只處理有 recipe.json 的資料夾，依代號排序；錯誤路徑加上「代號/」前綴。 @param input 專案相對路徑 → 文字（只需 .studio/recipes/ 底下的檔案）與規範。 @returns 可用範本與錯誤。 */
export function loadAllRecipes({ files, conventions }: { files: ReadonlyMap<string, string>; conventions: Conventions }): { recipes: LoadedRecipe[]; errors: ConfigError[] } {
  /** 範本代號 → 範本資料夾內容（相對路徑 → 文字）。 */
  const groups = new Map<string, Map<string, string>>();
  for (const [path, text] of files) {
    if (!path.startsWith(recipesDirectory)) continue;
    const [id, ...rest] = path.slice(recipesDirectory.length).split('/');
    if (!id || !rest.length) continue;
    const group = groups.get(id) ?? new Map<string, string>();
    group.set(rest.join('/'), text);
    groups.set(id, group);
  }
  const recipes: LoadedRecipe[] = [];
  const errors: ConfigError[] = [];
  for (const id of [...groups.keys()].sort()) {
    const group = groups.get(id) as Map<string, string>;
    if (!group.has('recipe.json')) continue;
    const loaded = loadRecipe({ id, files: group, conventions });
    if (loaded.value) recipes.push(loaded.value);
    else errors.push(...loaded.errors.map(error => ({ path: `${id}/${error.path}`, message: error.message })));
  }
  return { recipes, errors };
}
```

- [ ] **Step 5: 建立 `agents-doc.ts`**

```ts
/** @file 由規範與範本產生 AGENTS.md、CLAUDE.md 管理區塊的內容；純函式，同一份輸入輸出逐字相同，不含區塊標記。 */
import { describeParam } from './new-report';
import type { Conventions, NamingRule, Recipe } from './validation';

/** 把多行文字收成一行，避免破壞 Markdown 清單。 @param text 規範中的文字。 @returns 單行文字。 */
const oneLine = (text: string) => text.replace(/\s*\r?\n\s*/g, ' ');
/** 以反引號包住路徑、glob 或指令，避免被 Markdown 解讀。 @param text 原文。 @returns 程式碼樣式文字。 */
const code = (text: string) => `\`${oneLine(text)}\``;

/** 命名規則沒有自訂訊息時的預設說明。 @param rule 命名規則。 @returns 說明文字。 */
function namingDefault(rule: NamingRule): string {
  return [rule.style && `須使用 ${rule.style}`, rule.pattern && `須符合 /${rule.pattern}/`].filter(Boolean).join(' 且 ');
}

/** 產生 AGENTS.md 管理區塊的內容；各段只在規範有對應內容時出現。 @param input 規範與可用範本。 @returns 不含標記與結尾換行的 Markdown。 */
export function renderAgentsBody({ conventions, recipes }: { conventions: Conventions; recipes: readonly Recipe[] }): string {
  const lines: string[] = [`## 專案規範（${conventions.name} ${conventions.version}）`];
  /** 加入一段；沒有內容時整段省略。 */
  const section = ({ title, items }: { title: string; items: string[] }) => {
    if (items.length) lines.push('', `### ${title}`, ...items);
  };
  section({ title: '開發流程', items: [
    ...(recipes.length ? ['- 新增功能前先執行 `node .studio/studio.mjs new --list`；有合適範本就用 `node .studio/studio.mjs new <範本> <名稱> --yes` 產生'] : []),
    '- 修改完成後執行 `node .studio/studio.mjs check`，結束碼為 0 才算完成',
    '- 不可修改 `.studio/` 內的檔案；規範需要調整時請告知負責人',
  ] });
  section({ title: '說明', items: conventions.description ? [oneLine(conventions.description)] : [] });
  section({ title: '分層', items: Object.entries(conventions.layers).flatMap(([name, layer]) => [
    `- ${name}（${layer.include.map(code).join('、')}）：${oneLine(layer.description)}`,
    ...conventions.boundaries.filter(boundary => boundary.from === name).map(boundary => `  - 不可引用 ${boundary.forbid.join('、')}：${oneLine(boundary.message)}`),
  ]) });
  section({ title: '命名', items: conventions.naming.map(rule => `- ${code(rule.include)}${rule.target === 'directory' ? '（資料夾）' : ''}：${oneLine(rule.message ?? namingDefault(rule))}`) });
  section({ title: '檔頭', items: conventions.headers.map(rule => `- ${code(rule.include)}：${oneLine(rule.message)}`) });
  section({ title: '禁止寫法', items: conventions.content.map(rule => `- ${code(rule.include)}：${oneLine(rule.message)}`) });
  section({ title: '必要檔案與資料夾', items: [
    ...conventions.required.files.map(path => `- ${code(path)}`),
    ...conventions.required.directories.map(path => `- ${code(`${path.replace(/\/+$/, '')}/`)}`),
  ] });
  section({ title: '固定檔（不可修改）', items: conventions.fixed.map(path => `- ${code(path)}`) });
  section({ title: '可用範本', items: recipes.flatMap(recipe => [
    `- ${recipe.id}：${oneLine(recipe.name)}`,
    ...Object.entries(recipe.params).map(([key, param]) => `  - ${oneLine(describeParam({ key, param }))}`),
  ]) });
  section({ title: '檢查指令', items: conventions.commands.map(command => `- ${oneLine(command.name)}：${code(command.run)}`) });
  return lines.join('\n');
}

/** 產生 CLAUDE.md 管理區塊的內容：引用 AGENTS.md，讓 Claude Code 與 Codex 讀同一份規則。 @param input 是否啟用 Claude Code hook。 @returns 不含標記與結尾換行的 Markdown。 */
export function renderClaudeBody({ hooks }: { hooks: boolean }): string {
  return ['@AGENTS.md', ...(hooks ? ['', '- 編輯檔案後與結束回合前，studio 會自動檢查規範；被擋下時請依回報的問題修正後再繼續。'] : [])].join('\n');
}
```

（若 `NamingRule` 未從 validation.ts 匯出，改用 `Conventions['naming'][number]`。）

- [ ] **Step 6: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-agents-doc.test.ts tests/studio-kit-new-report.test.ts tests/studio-kit-recipes.test.ts && npm run check -w @workspace/studio-kit`
Expected: 全部 PASS；`tsc` 無錯誤。

- [ ] **Step 7: Commit**

```bash
git add packages/studio-kit/src/agents-doc.ts packages/studio-kit/src/new-report.ts packages/studio-kit/src/recipes.ts tests/studio-kit-agents-doc.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 AGENTS.md／CLAUDE.md 區塊內容與全部範本載入

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: 管理區塊

**Files:**
- Create: `packages/studio-kit/src/managed-block.ts`
- Test: `tests/studio-kit-managed-block.test.ts`

**Interfaces:**
- Produces:
  - `blockBegin`、`blockEnd`（字串常數，見 Global Constraints）
  - `renderBlock(body: string): string` — `${blockBegin}\n${body}\n${blockEnd}`
  - `type BlockResult = { status: 'create' | 'update' | 'unchanged'; text: string } | { status: 'manual'; reason: string }`
  - `applyManagedBlock({ text, body }: { text: string | null; body: string }): BlockResult`
  - `blockIsCurrent({ text, body }: { text: string | null; body: string }): boolean`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-managed-block.test.ts`：

```ts
/** @file 驗證管理區塊：新建、插在開頭、替換、已是最新、不成對或多組標記、舊版開始標記、CRLF。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyManagedBlock, blockBegin, blockEnd, blockIsCurrent, renderBlock } from '../packages/studio-kit/src/managed-block';

const block = renderBlock('內容 A');

test('檔案不存在時新建，空檔或沒有標記時插在開頭並保留手寫內容', () => {
  assert.equal(block, `${blockBegin}\n內容 A\n${blockEnd}`);
  assert.deepEqual(applyManagedBlock({ text: null, body: '內容 A' }), { status: 'create', text: `${block}\n` });
  assert.deepEqual(applyManagedBlock({ text: '', body: '內容 A' }), { status: 'update', text: `${block}\n` });
  assert.deepEqual(applyManagedBlock({ text: '# 手寫\n內容\n', body: '內容 A' }), { status: 'update', text: `${block}\n\n# 手寫\n內容\n` });
});

test('已有區塊時只替換區塊，內容相同時回報已是最新且原文不變', () => {
  const original = `# 手寫\n\n${renderBlock('舊內容')}\n\n## 其他\n`;
  assert.deepEqual(applyManagedBlock({ text: original, body: '內容 A' }), { status: 'update', text: `# 手寫\n\n${block}\n\n## 其他\n` });
  const current = `# 手寫\n\n${block}\n`;
  assert.deepEqual(applyManagedBlock({ text: current, body: '內容 A' }), { status: 'unchanged', text: current });
  assert.equal(blockIsCurrent({ text: current, body: '內容 A' }), true);
  assert.equal(blockIsCurrent({ text: original, body: '內容 A' }), false);
  assert.equal(blockIsCurrent({ text: null, body: '內容 A' }), false);
});

test('舊版開始標記也視為區塊並更新成新標記', () => {
  const old = '<!-- studio:begin 舊版說明 -->\n舊\n<!-- studio:end -->\n';
  assert.deepEqual(applyManagedBlock({ text: old, body: '內容 A' }), { status: 'update', text: `${block}\n` });
});

test('標記不成對或出現多組時交給手動處理', () => {
  for (const text of [`${blockBegin}\n沒有結尾\n`, `沒有開頭\n${blockEnd}\n`, `${block}\n${block}\n`, `${blockEnd}\n${blockBegin}\n`]) {
    const result = applyManagedBlock({ text, body: '內容 A' });
    assert.equal(result.status, 'manual', text);
  }
});

test('CRLF 檔案沿用 CRLF，比較時視同 LF', () => {
  const crlf = `# 手寫\r\n${renderBlock('舊').replace(/\n/g, '\r\n')}\r\n`;
  assert.deepEqual(applyManagedBlock({ text: crlf, body: '內容 A' }), { status: 'update', text: `# 手寫\r\n${block.replace(/\n/g, '\r\n')}\r\n` });
  const same = `${block.replace(/\n/g, '\r\n')}\r\n`;
  assert.equal(applyManagedBlock({ text: same, body: '內容 A' }).status, 'unchanged');
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-managed-block.test.ts`
Expected: FAIL（找不到 `managed-block` 模組）。

- [ ] **Step 3: 實作**

`packages/studio-kit/src/managed-block.ts`：

```ts
/** @file AGENTS.md／CLAUDE.md 的管理區塊：只改寫開始與結束標記之間的內容，區塊外的手寫內容不動；標記不成對時不硬改。純函式。 */

/** 管理區塊開始標記；舊版說明文字不同的開始標記也視為同一區塊。 */
export const blockBegin = '<!-- studio:begin 由 studio sync 產生，請勿手動修改；要調整請改 .studio/conventions.json 後執行 studio sync -->';
/** 管理區塊結束標記。 */
export const blockEnd = '<!-- studio:end -->';

/** 套用管理區塊的結果。 */
export type BlockResult = { status: 'create' | 'update' | 'unchanged'; text: string } | { status: 'manual'; reason: string };

/** 組成含標記的完整區塊（不含結尾換行）。 @param body 區塊內容。 @returns 區塊文字。 */
export function renderBlock(body: string): string {
  return `${blockBegin}\n${body}\n${blockEnd}`;
}

/** 把區塊寫進檔案文字：不存在則新建、沒有標記則插在開頭、唯一一組標記則替換；沿用原檔換行。 @param input 目前檔案文字（不存在為 null）與區塊內容。 @returns 套用結果。 */
export function applyManagedBlock({ text, body }: { text: string | null; body: string }): BlockResult {
  const block = renderBlock(body);
  if (text === null) return { status: 'create', text: `${block}\n` };
  if (text.trim() === '') return { status: 'update', text: `${block}\n` };
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const blockLines = block.split('\n');
  const begins = lines.flatMap((line, index) => (line.trim().startsWith('<!-- studio:begin') ? [index] : []));
  const ends = lines.flatMap((line, index) => (line.trim() === blockEnd ? [index] : []));
  if (!begins.length && !ends.length) return { status: 'update', text: [...blockLines, '', ...lines].join(newline) };
  if (begins.length !== 1 || ends.length !== 1 || ends[0] < begins[0]) {
    return { status: 'manual', reason: '管理區塊標記不成對或出現多組，請手動整理後再執行 studio sync' };
  }
  const current = lines.slice(begins[0], ends[0] + 1);
  if (current.length === blockLines.length && current.every((line, index) => line === blockLines[index])) return { status: 'unchanged', text };
  lines.splice(begins[0], ends[0] - begins[0] + 1, ...blockLines);
  return { status: 'update', text: lines.join(newline) };
}

/** 判斷檔案中的區塊是否與應有內容一致。 @param input 目前檔案文字與區塊內容。 @returns 是否已是最新。 */
export function blockIsCurrent({ text, body }: { text: string | null; body: string }): boolean {
  return applyManagedBlock({ text, body }).status === 'unchanged';
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-managed-block.test.ts && npm run check -w @workspace/studio-kit`
Expected: 5 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/managed-block.ts tests/studio-kit-managed-block.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 AGENTS.md／CLAUDE.md 管理區塊

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: Claude Code hook 設定與 pre-commit 腳本

**Files:**
- Create: `packages/studio-kit/src/claude-settings.ts`
- Create: `packages/studio-kit/src/git-hook.ts`
- Test: `tests/studio-kit-claude-settings.test.ts`

**Interfaces:**
- Produces:
  - `claude-settings.ts`：`claudeSettingsPath = '.claude/settings.json'`、`postEditCommand`、`stopCommand`、`interface HookEntry { matcher?: string; hooks: Array<{ type: 'command'; command: string }> }`、`studioHookEntries(): { PostToolUse: HookEntry; Stop: HookEntry }`、`isStudioEntry(entry: unknown): boolean`、`type SettingsResult = { status: 'create' | 'update' | 'unchanged'; text: string } | { status: 'manual'; reason: string }`、`mergeClaudeSettings(text: string | null): SettingsResult`、`claudeSettingsIsCurrent(text: string | null): boolean`
  - `git-hook.ts`：`preCommitPath = '.studio/hooks/pre-commit'`、`studioHooksPath = '.studio/hooks'`、`preCommitScript: string`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-claude-settings.test.ts`：

```ts
/** @file 驗證 Claude Code hook 設定的新建、合併（保留其他設定與使用者 hook）、冪等、無法解析時交給手動，以及 pre-commit 腳本內容。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeSettingsIsCurrent, mergeClaudeSettings, postEditCommand, stopCommand, studioHookEntries } from '../packages/studio-kit/src/claude-settings';
import { preCommitPath, preCommitScript, studioHooksPath } from '../packages/studio-kit/src/git-hook';

/** 取出成功結果的文字。 @param result 合併結果。 @returns 文字。 */
const textOf = (result: ReturnType<typeof mergeClaudeSettings>) => ('text' in result ? result.text : '');

test('hook 指令使用 CLAUDE_PROJECT_DIR，不存在時新建', () => {
  assert.equal(postEditCommand, 'node "$CLAUDE_PROJECT_DIR/.studio/studio.mjs" hook claude-post-edit');
  assert.equal(stopCommand, 'node "$CLAUDE_PROJECT_DIR/.studio/studio.mjs" hook claude-stop');
  const created = mergeClaudeSettings(null);
  assert.equal(created.status, 'create');
  const entries = studioHookEntries();
  assert.deepEqual(JSON.parse(textOf(created)), { hooks: { PostToolUse: [entries.PostToolUse], Stop: [entries.Stop] } });
  assert.ok(textOf(created).endsWith('}\n'));
});

test('合併時保留其他設定與使用者 hook，替換舊的 studio 項目；再合併一次為已是最新', () => {
  const existing = JSON.stringify({
    permissions: { allow: ['Bash(npm test)'] },
    hooks: {
      PostToolUse: [
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] },
        { matcher: 'Edit', hooks: [{ type: 'command', command: 'node .studio/studio.mjs hook claude-post-edit' }] },
      ],
      Notification: [{ hooks: [{ type: 'command', command: 'say done' }] }],
    },
  }, null, 2);
  const merged = mergeClaudeSettings(existing);
  assert.equal(merged.status, 'update');
  const value = JSON.parse(textOf(merged));
  assert.deepEqual(Object.keys(value), ['permissions', 'hooks']);
  assert.deepEqual(value.hooks.PostToolUse.map((entry: { matcher: string }) => entry.matcher), ['Bash', 'Edit|Write|MultiEdit']);
  assert.deepEqual(value.hooks.Notification, [{ hooks: [{ type: 'command', command: 'say done' }] }]);
  assert.equal(value.hooks.Stop.length, 1);
  assert.deepEqual(mergeClaudeSettings(textOf(merged)), { status: 'unchanged', text: textOf(merged) });
  const reformatted = JSON.stringify(value, null, 4);
  assert.deepEqual(mergeClaudeSettings(reformatted), { status: 'unchanged', text: reformatted });
});

test('無法解析、根不是物件、hooks 或事件格式錯誤時交給手動處理', () => {
  for (const text of ['{', '[]', '{"hooks":[]}', '{"hooks":{"Stop":{}}}']) assert.equal(mergeClaudeSettings(text).status, 'manual', text);
});

test('判斷 studio hook 設定是否為最新', () => {
  const current = textOf(mergeClaudeSettings(null));
  assert.equal(claudeSettingsIsCurrent(current), true);
  assert.equal(claudeSettingsIsCurrent(null), false);
  assert.equal(claudeSettingsIsCurrent('{'), false);
  assert.equal(claudeSettingsIsCurrent('{"hooks":{}}'), false);
  const duplicated = JSON.parse(current);
  duplicated.hooks.Stop.push(duplicated.hooks.Stop[0]);
  assert.equal(claudeSettingsIsCurrent(JSON.stringify(duplicated)), false);
});

test('pre-commit 腳本檢查暫存區', () => {
  assert.equal(preCommitPath, '.studio/hooks/pre-commit');
  assert.equal(studioHooksPath, '.studio/hooks');
  assert.ok(preCommitScript.startsWith('#!/bin/sh\n'));
  assert.ok(preCommitScript.endsWith('exec node .studio/studio.mjs check --staged\n'));
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-claude-settings.test.ts`
Expected: FAIL（找不到模組）。

- [ ] **Step 3: 實作**

`packages/studio-kit/src/git-hook.ts`：

```ts
/** @file git pre-commit 腳本內容與位置；hook 放在 .studio/hooks 並以 core.hooksPath 指向，讓 hook 隨 repo 版本控管。 */

/** pre-commit 腳本在專案中的位置。 */
export const preCommitPath = '.studio/hooks/pre-commit';
/** core.hooksPath 應設定的值。 */
export const studioHooksPath = '.studio/hooks';
/** pre-commit 腳本：commit 前只檢查暫存區中的檔案。 */
export const preCommitScript = '#!/bin/sh\n# 由 studio sync 產生，請勿手動修改；commit 前檢查暫存區中的檔案是否符合規範。\nexec node .studio/studio.mjs check --staged\n';
```

`packages/studio-kit/src/claude-settings.ts`：

```ts
/** @file 產生並合併 Claude Code 的 studio hook 設定；純函式，只替換 sync 管理的項目，其他設定、使用者 hook 與鍵順序原樣保留。 */

/** Claude Code 專案設定檔位置。 */
export const claudeSettingsPath = '.claude/settings.json';
/** 以 CLAUDE_PROJECT_DIR 定位工具，無論 Claude Code 在哪個子資料夾都能執行。 */
const scriptPath = '"$CLAUDE_PROJECT_DIR/.studio/studio.mjs"';
/** 編輯後檢查該檔案的指令。 */
export const postEditCommand = `node ${scriptPath} hook claude-post-edit`;
/** 結束回合前檢查變動檔案的指令。 */
export const stopCommand = `node ${scriptPath} hook claude-stop`;

/** settings.json 中的一個 hook 項目。 */
export interface HookEntry {
  /** 觸發的工具名稱樣式；Stop 事件不需要。 */ matcher?: string;
  /** 要執行的指令。 */ hooks: Array<{ type: 'command'; command: string }>;
}

/** 合併結果。 */
export type SettingsResult = { status: 'create' | 'update' | 'unchanged'; text: string } | { status: 'manual'; reason: string };

/** sync 管理的兩個事件。 */
const events = ['PostToolUse', 'Stop'] as const;

/** sync 應寫入的 hook 項目。 @returns 兩個事件各一個項目。 */
export function studioHookEntries(): { PostToolUse: HookEntry; Stop: HookEntry } {
  return {
    PostToolUse: { matcher: 'Edit|Write|MultiEdit', hooks: [{ type: 'command', command: postEditCommand }] },
    Stop: { hooks: [{ type: 'command', command: stopCommand }] },
  };
}

/** 判斷值是否為一般物件。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 判斷 hook 項目是否由 sync 管理：任一指令呼叫 .studio/studio.mjs 的 hook 子指令。 @param entry settings.json 中的項目。 @returns 是否由 sync 管理。 */
export function isStudioEntry(entry: unknown): boolean {
  if (!isRecord(entry) || !Array.isArray(entry.hooks)) return false;
  return entry.hooks.some(hook => isRecord(hook) && typeof hook.command === 'string' && /\.studio\/studio\.mjs"?\s+hook\s/.test(hook.command));
}

/** 解析 settings.json；無法使用時回傳原因。 @param text 檔案文字。 @returns 設定物件或原因。 */
function parseSettings(text: string): Record<string, unknown> | { reason: string } {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { reason: '.claude/settings.json 不是合法的 JSON，請修正後再執行 studio sync' };
  }
  if (!isRecord(value)) return { reason: '.claude/settings.json 的根節點必須是物件' };
  if (value.hooks !== undefined && !isRecord(value.hooks)) return { reason: '.claude/settings.json 的 hooks 必須是物件' };
  for (const event of events) {
    const list = isRecord(value.hooks) ? value.hooks[event] : undefined;
    if (list !== undefined && !Array.isArray(list)) return { reason: `.claude/settings.json 的 hooks.${event} 必須是陣列` };
  }
  return value;
}

/** 判斷 settings.json 中 sync 管理的項目是否恰好為應有的項目。 @param text 檔案文字（不存在為 null）。 @returns 是否已是最新。 */
export function claudeSettingsIsCurrent(text: string | null): boolean {
  if (text === null) return false;
  const settings = parseSettings(text);
  if ('reason' in settings) return false;
  const hooks = isRecord(settings.hooks) ? settings.hooks : {};
  const expected = studioHookEntries();
  return events.every(event => {
    const list = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    const managed = list.filter(isStudioEntry);
    return managed.length === 1 && JSON.stringify(managed[0]) === JSON.stringify(expected[event]);
  });
}

/** 把 studio hook 合併進 settings.json：移除舊的 sync 項目再附加應有項目；已是最新時不改寫，保留原本格式。 @param text 檔案文字（不存在為 null）。 @returns 合併結果。 */
export function mergeClaudeSettings(text: string | null): SettingsResult {
  const entries = studioHookEntries();
  if (text === null) return { status: 'create', text: `${JSON.stringify({ hooks: { PostToolUse: [entries.PostToolUse], Stop: [entries.Stop] } }, null, 2)}\n` };
  const settings = parseSettings(text);
  if ('reason' in settings) return { status: 'manual', reason: settings.reason };
  if (claudeSettingsIsCurrent(text)) return { status: 'unchanged', text };
  const hooks: Record<string, unknown> = isRecord(settings.hooks) ? { ...settings.hooks } : {};
  for (const event of events) {
    const list = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    hooks[event] = [...list.filter(entry => !isStudioEntry(entry)), entries[event]];
  }
  return { status: 'update', text: `${JSON.stringify({ ...settings, hooks }, null, 2)}\n` };
}
```

- [ ] **Step 4: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-claude-settings.test.ts && npm run check -w @workspace/studio-kit`
Expected: 5 個測試 PASS；`tsc` 無錯誤。

- [ ] **Step 5: Commit**

```bash
git add packages/studio-kit/src/claude-settings.ts packages/studio-kit/src/git-hook.ts tests/studio-kit-claude-settings.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 Claude Code hook 設定合併與 pre-commit 腳本

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: sync 變更清單與過期偵測

**Files:**
- Create: `packages/studio-kit/src/sync.ts`
- Modify: `packages/studio-kit/src/engine.ts`
- Test: `tests/studio-kit-sync.test.ts`

**Interfaces:**
- Consumes: Task 3–5 的全部匯出；`Finding`（types.ts）；`Conventions`、`Recipe`（validation.ts）；`loadAllRecipes`（recipes.ts）
- Produces:
  - `type HooksPathState = { kind: 'no-git' } | { kind: 'not-top-level' } | { kind: 'unset' } | { kind: 'value'; value: string }`
  - `type SyncTarget = 'agents' | 'claude' | 'claudeHooks' | 'gitHook' | 'hooksPath'`
  - `interface SyncTargetState { target: SyncTarget; path: string; status: 'create' | 'update' | 'unchanged' | 'manual' | 'skipped'; reason?: string }`
  - `interface SyncPlan { targets: SyncTargetState[]; create: Array<{ path: string; text: string }>; edits: Array<{ path: string; before: string; after: string }> }`
  - `hooksPathLabel = 'git config core.hooksPath'`
  - `planSync({ conventions, recipes, readText, hooksPath }: { conventions: Conventions; recipes: readonly Recipe[]; readText: (path: string) => string | null; hooksPath: HooksPathState }): SyncPlan | null`（規範沒有 `sync` 時為 null）
  - `syncFindings({ conventions, recipes, readText }: { conventions: Conventions; recipes: readonly Recipe[]; readText: (path: string) => string | null }): Finding[]`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-sync.test.ts`：

```ts
/** @file 驗證 sync 變更清單（各目標狀態、開關、hooksPath 各情況、保留手寫內容）與過期偵測，以及引擎的 sync 規則。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkProject } from '../packages/studio-kit/src/engine';
import { createLock } from '../packages/studio-kit/src/lock';
import { planSync, syncFindings, type HooksPathState } from '../packages/studio-kit/src/sync';
import { parseConventions, type Conventions } from '../packages/studio-kit/src/validation';

/** 解析測試用規範。 @param value 規範欄位。 @returns 規範。 */
const conventionsOf = (value: Record<string, unknown>) => parseConventions(JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', ...value })).value as Conventions;
/** 以 Map 提供檔案文字。 @param files 路徑與內容。 @returns readText。 */
const reader = (files: Map<string, string>) => (path: string) => files.get(path) ?? null;
const unset: HooksPathState = { kind: 'unset' };

test('規範沒有 sync 時不產生任何內容', () => {
  assert.equal(planSync({ conventions: conventionsOf({}), recipes: [], readText: () => null, hooksPath: unset }), null);
  assert.deepEqual(syncFindings({ conventions: conventionsOf({}), recipes: [], readText: () => null }), []);
});

test('全新專案：四個檔案新增、hooksPath 將設定；套用後再算一次全部已是最新', () => {
  const conventions = conventionsOf({ sync: {} });
  const plan = planSync({ conventions, recipes: [], readText: () => null, hooksPath: unset });
  assert.ok(plan);
  assert.deepEqual(plan.targets.map(item => [item.target, item.path, item.status]), [
    ['agents', 'AGENTS.md', 'create'],
    ['claude', 'CLAUDE.md', 'create'],
    ['claudeHooks', '.claude/settings.json', 'create'],
    ['gitHook', '.studio/hooks/pre-commit', 'create'],
    ['hooksPath', 'git config core.hooksPath', 'create'],
  ]);
  assert.deepEqual(plan.create.map(file => file.path), ['AGENTS.md', 'CLAUDE.md', '.claude/settings.json', '.studio/hooks/pre-commit']);
  assert.deepEqual(plan.edits, []);
  const files = new Map(plan.create.map(file => [file.path, file.text]));
  const again = planSync({ conventions, recipes: [], readText: reader(files), hooksPath: { kind: 'value', value: '.studio/hooks' } });
  assert.deepEqual(again?.targets.map(item => item.status), ['unchanged', 'unchanged', 'unchanged', 'unchanged', 'unchanged']);
  assert.deepEqual(syncFindings({ conventions, recipes: [], readText: reader(files) }), []);
});

test('個別關閉、保留手寫內容、hooksPath 的其他情況', () => {
  const partial = planSync({ conventions: conventionsOf({ sync: { claude: false, gitHook: false } }), recipes: [], readText: () => null, hooksPath: unset });
  assert.deepEqual(partial?.targets.map(item => item.target), ['agents', 'claudeHooks']);

  const conventions = conventionsOf({ sync: {} });
  const handwritten = new Map([['AGENTS.md', '# 團隊說明\n']]);
  const plan = planSync({ conventions, recipes: [], readText: reader(handwritten), hooksPath: { kind: 'value', value: '.husky' } });
  assert.equal(plan?.targets[0].status, 'update');
  assert.equal(plan?.edits[0].path, 'AGENTS.md');
  assert.ok(plan?.edits[0].after.endsWith('\n\n# 團隊說明\n'));
  const hooksPath = plan?.targets.find(item => item.target === 'hooksPath');
  assert.equal(hooksPath?.status, 'manual');
  assert.match(hooksPath?.reason ?? '', /\.husky.*check --staged/);
  assert.equal(planSync({ conventions, recipes: [], readText: () => null, hooksPath: { kind: 'no-git' } })?.targets.at(-1)?.status, 'skipped');
  assert.equal(planSync({ conventions, recipes: [], readText: () => null, hooksPath: { kind: 'not-top-level' } })?.targets.at(-1)?.status, 'manual');
});

test('過期偵測列出每個過期的目標', () => {
  const conventions = conventionsOf({ sync: {} });
  assert.deepEqual(syncFindings({ conventions, recipes: [], readText: () => null }).map(finding => [finding.rule, finding.path]), [
    ['sync', 'AGENTS.md'], ['sync', 'CLAUDE.md'], ['sync', '.claude/settings.json'], ['sync', '.studio/hooks/pre-commit'],
  ]);
});

test('引擎在規範宣告 sync 時加入 sync 規則，排在 lock 之後', () => {
  const conventionsText = JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', sync: { claude: false, claudeHooks: false, gitHook: false } });
  const lockText = JSON.stringify(createLock({ conventionsText, fixedTexts: {}, tool: 'test', now: new Date(0) }));
  const files: Record<string, string> = {};
  const read = (path: string) => (path in files ? { text: files[path] } : { skip: '無法讀取' });
  const stale = checkProject({ conventionsText, lockText, files: Object.keys(files), read, changed: null });
  assert.deepEqual(stale.findings.map(finding => [finding.rule, finding.path]), [['sync', 'AGENTS.md']]);
  assert.deepEqual(stale.skipped, []);
  const plan = planSync({ conventions: conventionsOf({ sync: { claude: false, claudeHooks: false, gitHook: false } }), recipes: [], readText: () => null, hooksPath: unset });
  files['AGENTS.md'] = plan?.create[0].text ?? '';
  assert.deepEqual(checkProject({ conventionsText, lockText, files: Object.keys(files), read, changed: [] }).findings, []);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-sync.test.ts`
Expected: FAIL（找不到 `sync` 模組）。

- [ ] **Step 3: 實作 `sync.ts`**

```ts
/** @file sync 的變更清單與過期偵測：由規範與範本算出 AGENTS.md、CLAUDE.md、Claude Code hook、pre-commit 的應有內容並與現況比對；純函式，讀檔與 git 狀態由呼叫端提供。 */
import { renderAgentsBody, renderClaudeBody } from './agents-doc';
import { claudeSettingsIsCurrent, claudeSettingsPath, mergeClaudeSettings } from './claude-settings';
import { preCommitPath, preCommitScript, studioHooksPath } from './git-hook';
import { applyManagedBlock, blockIsCurrent } from './managed-block';
import type { Finding } from './types';
import type { Conventions, Recipe } from './validation';

/** git core.hooksPath 的狀態，由呼叫端查詢 git 後提供。 */
export type HooksPathState = { kind: 'no-git' } | { kind: 'not-top-level' } | { kind: 'unset' } | { kind: 'value'; value: string };
/** sync 處理的目標。 */
export type SyncTarget = 'agents' | 'claude' | 'claudeHooks' | 'gitHook' | 'hooksPath';
/** 單一目標的狀態。 */
export interface SyncTargetState {
  /** 目標種類。 */ target: SyncTarget;
  /** 檔案路徑；hooksPath 為「git config core.hooksPath」。 */ path: string;
  /** 新增、更新、已是最新、需要手動處理或略過。 */ status: 'create' | 'update' | 'unchanged' | 'manual' | 'skipped';
  /** 需要手動處理或略過的原因。 */ reason?: string;
}
/** sync 的變更清單；create／edits 交給 applyPlan 寫入。 */
export interface SyncPlan {
  /** 每個已啟用目標的狀態，依固定順序。 */ targets: SyncTargetState[];
  /** 要新增的檔案。 */ create: Array<{ path: string; text: string }>;
  /** 要修改的檔案與修改前後內容。 */ edits: Array<{ path: string; before: string; after: string }>;
}

/** 回報中代表 git 設定的路徑名稱。 */
export const hooksPathLabel = 'git config core.hooksPath';

/** 依規範算出變更清單；規範沒有 sync 時回傳 null。 @param input 規範、可用範本、讀檔函式與 hooksPath 狀態。 @returns 變更清單或 null。 */
export function planSync({ conventions, recipes, readText, hooksPath }: {
  conventions: Conventions; recipes: readonly Recipe[]; readText: (path: string) => string | null; hooksPath: HooksPathState;
}): SyncPlan | null {
  const settings = conventions.sync;
  if (!settings) return null;
  const plan: SyncPlan = { targets: [], create: [], edits: [] };
  /** 依計算結果記錄狀態與寫入項目。 */
  const record = ({ target, path, before, result }: {
    target: SyncTarget; path: string; before: string | null;
    result: { status: 'create' | 'update' | 'unchanged'; text: string } | { status: 'manual'; reason: string };
  }) => {
    if (result.status === 'manual') {
      plan.targets.push({ target, path, status: 'manual', reason: result.reason });
      return;
    }
    plan.targets.push({ target, path, status: result.status });
    if (result.status === 'create') plan.create.push({ path, text: result.text });
    if (result.status === 'update' && before !== null) plan.edits.push({ path, before, after: result.text });
  };
  if (settings.agents) {
    const before = readText('AGENTS.md');
    record({ target: 'agents', path: 'AGENTS.md', before, result: applyManagedBlock({ text: before, body: renderAgentsBody({ conventions, recipes }) }) });
  }
  if (settings.claude) {
    const before = readText('CLAUDE.md');
    record({ target: 'claude', path: 'CLAUDE.md', before, result: applyManagedBlock({ text: before, body: renderClaudeBody({ hooks: settings.claudeHooks }) }) });
  }
  if (settings.claudeHooks) {
    const before = readText(claudeSettingsPath);
    record({ target: 'claudeHooks', path: claudeSettingsPath, before, result: mergeClaudeSettings(before) });
  }
  if (settings.gitHook) {
    const before = readText(preCommitPath);
    const status = before === null ? 'create' : before.replace(/\r\n/g, '\n') === preCommitScript ? 'unchanged' : 'update';
    record({ target: 'gitHook', path: preCommitPath, before, result: { status, text: status === 'unchanged' ? (before as string) : preCommitScript } });
    if (hooksPath.kind === 'no-git') plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'skipped', reason: '不是 git repo' });
    else if (hooksPath.kind === 'not-top-level') plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'manual', reason: '專案根目錄不是 git repo 的頂層，請手動設定 pre-commit hook 執行 node .studio/studio.mjs check --staged' });
    else if (hooksPath.kind === 'unset') plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'create' });
    else if (hooksPath.value === studioHooksPath) plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'unchanged' });
    else plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'manual', reason: `core.hooksPath 已設為 ${hooksPath.value}；請在既有的 pre-commit hook 中加入 node .studio/studio.mjs check --staged` });
  }
  return plan;
}

/** 過期偵測：規範宣告 sync 時，比對各已啟用目標的應有內容。 @param input 規範、可用範本與讀檔函式。 @returns sync 規則的問題。 */
export function syncFindings({ conventions, recipes, readText }: {
  conventions: Conventions; recipes: readonly Recipe[]; readText: (path: string) => string | null;
}): Finding[] {
  const settings = conventions.sync;
  if (!settings) return [];
  const findings: Finding[] = [];
  const stale = '規範區塊已過期，請執行 studio sync';
  if (settings.agents && !blockIsCurrent({ text: readText('AGENTS.md'), body: renderAgentsBody({ conventions, recipes }) })) findings.push({ rule: 'sync', path: 'AGENTS.md', message: `studio ${stale}` });
  if (settings.claude && !blockIsCurrent({ text: readText('CLAUDE.md'), body: renderClaudeBody({ hooks: settings.claudeHooks }) })) findings.push({ rule: 'sync', path: 'CLAUDE.md', message: `studio ${stale}` });
  if (settings.claudeHooks && !claudeSettingsIsCurrent(readText(claudeSettingsPath))) findings.push({ rule: 'sync', path: claudeSettingsPath, message: 'studio 的 Claude Code hook 設定已過期，請執行 studio sync' });
  if (settings.gitHook && readText(preCommitPath)?.replace(/\r\n/g, '\n') !== preCommitScript) findings.push({ rule: 'sync', path: preCommitPath, message: 'pre-commit hook 已過期，請執行 studio sync' });
  return findings;
}
```

- [ ] **Step 4: 在引擎加入 sync 規則**

`engine.ts` import 加入：

```ts
import { loadAllRecipes } from './recipes';
import { syncFindings } from './sync';
```

在建立 `recipes` Map 之後加入：

```ts
  /** 只讀取列檔清單中存在的檔案，避免把不存在的 AGENTS.md 等記成「無法讀取」。 */
  const listed = new Set(input.files);
  const readListed = (path: string) => (listed.has(path) ? text(path) ?? null : null);
  const loadedRecipes = conventions.sync ? loadAllRecipes({ files: recipes, conventions }).recipes.map(item => item.recipe) : [];
```

並在 `findings` 陣列中 `...checkLock(...)` 之後加入：

```ts
    ...syncFindings({ conventions, recipes: loadedRecipes, readText: readListed }),
```

- [ ] **Step 5: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-sync.test.ts tests/studio-kit-engine.test.ts && npm run check -w @workspace/studio-kit`
Expected: 全部 PASS；`tsc` 無錯誤。

- [ ] **Step 6: Commit**

```bash
git add packages/studio-kit/src/sync.ts packages/studio-kit/src/engine.ts tests/studio-kit-sync.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 sync 變更清單與過期偵測

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: `sync` 子指令

**Files:**
- Create: `packages/studio-kit/src/sync-report.ts`
- Create: `packages/studio-kit/src/sync-command.ts`
- Modify: `packages/studio-kit/src/files.ts`（`readHooksPath`、`setHooksPath`）
- Modify: `packages/studio-kit/src/cli-types.ts`、`packages/studio-kit/src/cli.ts`
- Test: `tests/studio-kit-sync-cli.test.ts`

**Interfaces:**
- Consumes: `planSync`、`HooksPathState`、`SyncTargetState`（Task 6）；`loadAllRecipes`（Task 3）；`applyPlan`（apply.ts）；`approvalErrors`、`readRegularFile`（Task 1）；`preCommitPath`、`studioHooksPath`（Task 5）
- Produces:
  - `files.ts`：`readHooksPath({ root }: { root: string }): HooksPathState`、`setHooksPath({ root }: { root: string }): boolean`
  - `sync-report.ts`：`interface SyncReport { enabled: boolean; targets: SyncTargetState[]; applied: boolean; errors: ConfigError[] }`、`exitCodeOfSync(report: SyncReport): 0 | 2`、`formatSyncText({ report, color }: { report: SyncReport; color: boolean }): string`
  - `sync-command.ts`：`runSync({ root, options, io }: { root: string; options: CliOptions; io: CliIo }): number`
  - `CliOptions.command` 增加 `'sync'`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-sync-cli.test.ts`：

```ts
/** @file 打包 studio.mjs 後在暫存專案實際執行 sync：未啟用、預覽不寫入、寫入與冪等、保留手寫內容、git hooksPath、未核准、改規範後 check 回報過期。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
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

/** 執行打包後的 CLI。 @param input 工作目錄與參數。 @returns 結束碼與輸出。 */
function cli({ cwd, args }: { cwd: string; args: string[] }) {
  const result = spawnSync(process.execPath, [studio, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
/** 以固定身分執行 git。 @param input 工作目錄與參數。 @returns 標準輸出。 */
function git({ cwd, args }: { cwd: string; args: string[] }) {
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
}
/** 建立已 lock 的暫存專案。 @param input 規範欄位、其他檔案與是否初始化 git。 @returns 專案根目錄。 */
async function project({ conventions, files = {}, repo = false }: { conventions: Record<string, unknown>; files?: Record<string, string>; repo?: boolean }) {
  const root = await mkdtemp(join(tmpdir(), 'studio-sync-'));
  temps.push(root);
  if (repo) git({ cwd: root, args: ['init', '-q'] });
  const all = { '.studio/conventions.json': JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', ...conventions }, null, 2), ...files };
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  assert.equal(cli({ cwd: root, args: ['lock'] }).status, 0);
  return root;
}
/** 執行 sync --json。 @param input 工作目錄與額外參數。 @returns 結束碼與報告。 */
function syncJson({ cwd, args = [] }: { cwd: string; args?: string[] }) {
  const result = cli({ cwd, args: ['sync', '--json', ...args] });
  return { status: result.status, report: JSON.parse(result.stdout) };
}

test('規範沒有 sync 時不產生任何內容', async () => {
  const root = await project({ conventions: {} });
  const result = cli({ cwd: root, args: ['sync', '--yes'] });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /規範未設定 sync/);
  assert.equal(existsSync(join(root, 'AGENTS.md')), false);
});

test('預覽不寫入；--yes 寫入全部目標並保留手寫內容；第二次全部已是最新；check 通過', async () => {
  const root = await project({ conventions: { sync: {}, naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }] }, files: { 'AGENTS.md': '# 團隊說明\n' } });
  const preview = syncJson({ cwd: root });
  assert.equal(preview.status, 0);
  assert.equal(preview.report.applied, false);
  assert.deepEqual(preview.report.targets.map((item: { target: string; status: string }) => [item.target, item.status]), [
    ['agents', 'update'], ['claude', 'create'], ['claudeHooks', 'create'], ['gitHook', 'create'], ['hooksPath', 'skipped'],
  ]);
  assert.equal(existsSync(join(root, 'CLAUDE.md')), false);

  const applied = cli({ cwd: root, args: ['sync', '--yes'] });
  assert.equal(applied.status, 0, applied.stdout);
  const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
  assert.match(agents, /^<!-- studio:begin /);
  assert.match(agents, /- `src\/\*\*\/\*\.ts`：須使用 kebab-case/);
  assert.ok(agents.endsWith('\n\n# 團隊說明\n'));
  assert.match(readFileSync(join(root, 'CLAUDE.md'), 'utf8'), /@AGENTS\.md/);
  assert.match(readFileSync(join(root, '.claude/settings.json'), 'utf8'), /hook claude-post-edit/);
  assert.ok(statSync(join(root, '.studio/hooks/pre-commit')).mode & 0o111);
  assert.equal(cli({ cwd: root, args: ['check'] }).status, 0);

  const again = syncJson({ cwd: root, args: ['--yes'] });
  assert.equal(again.status, 0);
  assert.deepEqual(again.report.targets.map((item: { status: string }) => item.status), ['unchanged', 'unchanged', 'unchanged', 'unchanged', 'skipped']);
  assert.match(cli({ cwd: root, args: ['sync'] }).stdout, /結果：全部已是最新/);
});

test('git repo：設定 core.hooksPath；既有其他 hooksPath 時改為手動處理且不覆蓋', async () => {
  const root = await project({ conventions: { sync: {} }, repo: true });
  assert.equal(cli({ cwd: root, args: ['sync', '--yes'] }).status, 0);
  assert.equal(git({ cwd: root, args: ['config', '--get', 'core.hooksPath'] }).trim(), '.studio/hooks');

  const husky = await project({ conventions: { sync: {} }, repo: true });
  git({ cwd: husky, args: ['config', 'core.hooksPath', '.husky'] });
  const { status, report } = syncJson({ cwd: husky, args: ['--yes'] });
  assert.equal(status, 0);
  const hooksPath = report.targets.find((item: { target: string }) => item.target === 'hooksPath');
  assert.equal(hooksPath.status, 'manual');
  assert.equal(git({ cwd: husky, args: ['config', '--get', 'core.hooksPath'] }).trim(), '.husky');
});

test('規範未核准時拒絕；改規範並重新 lock 後 check 回報過期，sync 後恢復', async () => {
  const root = await project({ conventions: { sync: { claudeHooks: false, gitHook: false } } });
  assert.equal(cli({ cwd: root, args: ['sync', '--yes'] }).status, 0);
  const conventionsPath = join(root, '.studio/conventions.json');
  const changed = { ...JSON.parse(readFileSync(conventionsPath, 'utf8')), fixed: [] as string[], description: '新增說明' };
  await writeFile(conventionsPath, JSON.stringify(changed, null, 2));
  const refused = syncJson({ cwd: root, args: ['--yes'] });
  assert.equal(refused.status, 2);
  assert.ok(refused.report.errors.length > 0);

  assert.equal(cli({ cwd: root, args: ['lock'] }).status, 0);
  const check = JSON.parse(cli({ cwd: root, args: ['check', '--json'] }).stdout);
  assert.deepEqual(check.findings.map((finding: { rule: string; path: string }) => [finding.rule, finding.path]), [['sync', 'AGENTS.md']]);
  assert.equal(cli({ cwd: root, args: ['sync', '--yes'] }).status, 0);
  assert.equal(cli({ cwd: root, args: ['check'] }).status, 0);
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-sync-cli.test.ts`
Expected: FAIL（`sync` 為不認得的指令）。

- [ ] **Step 3: `files.ts` 加入 hooksPath 函式**

import 加入 `realpathSync`（自 `node:fs`）、`import { studioHooksPath } from './git-hook';`、`import type { HooksPathState } from './sync';`。在檔案最後加入：

```ts
/** 查詢 git core.hooksPath 的狀態。 @param input 專案根目錄。 @returns 狀態：不是 git repo、根目錄不是 repo 頂層、未設定或目前的值。 */
export function readHooksPath({ root }: { root: string }): HooksPathState {
  const top = git({ root, args: ['rev-parse', '--show-toplevel'] });
  if (!top) return { kind: 'no-git' };
  if (realpathSync(top.toString('utf8').trim()) !== realpathSync(root)) return { kind: 'not-top-level' };
  const value = git({ root, args: ['config', '--get', 'core.hooksPath'] });
  return value ? { kind: 'value', value: value.toString('utf8').trim() } : { kind: 'unset' };
}

/** 把 core.hooksPath 設為 .studio/hooks。 @param input 專案根目錄。 @returns 是否成功。 */
export function setHooksPath({ root }: { root: string }): boolean {
  return git({ root, args: ['config', 'core.hooksPath', studioHooksPath] }) !== null;
}
```

- [ ] **Step 4: 建立 `sync-report.ts`**

```ts
/** @file studio sync 的報告、結束碼與文字輸出；純函式，不讀寫檔案。 */
import type { SyncTargetState } from './sync';
import type { ConfigError } from './validation';

/** 訊息縮排。 */
const indent = '    ';

/** studio sync 的完整報告；--json 直接輸出此物件。 */
export interface SyncReport {
  /** 規範是否宣告 sync。 */ enabled: boolean;
  /** 每個已啟用目標的狀態。 */ targets: SyncTargetState[];
  /** 是否已執行寫入（--yes）。 */ applied: boolean;
  /** 未核准、設定、寫入或 git 設定錯誤。 */ errors: ConfigError[];
}

/** 狀態的顯示符號與文字。 */
const statusLabels: Record<SyncTargetState['status'], string> = { create: '+ 新增', update: '~ 更新', unchanged: '= 已是最新', manual: '! 手動', skipped: '- 略過' };

/** 決定結束碼。 @param report 報告。 @returns 0 成功、2 錯誤。 */
export function exitCodeOfSync(report: SyncReport): 0 | 2 {
  return report.errors.length ? 2 : 0;
}

/** 輸出 studio sync 的文字報告。 @param input 報告與是否輸出色碼。 @returns 以換行結尾的文字。 */
export function formatSyncText({ report, color }: { report: SyncReport; color: boolean }): string {
  const red = (value: string) => (color ? `\u001b[31m${value}\u001b[0m` : value);
  const lines: string[] = ['studio sync'];
  if (!report.enabled && !report.errors.length) {
    lines.push('規範未設定 sync，未產生任何內容；要啟用請在 .studio/conventions.json 加入 "sync": {} 並由負責人重新 lock');
    return `${lines.join('\n')}\n`;
  }
  for (const item of report.targets) lines.push(`${statusLabels[item.status]}  ${item.path}${item.reason ? `：${item.reason}` : ''}`);
  for (const error of report.errors) lines.push(`${red('✗')} 錯誤  ${error.path}`, `${indent}${error.message}`);
  const pending = report.targets.filter(item => item.status === 'create' || item.status === 'update').length;
  if (report.errors.length) lines.push(`結果：有 ${report.errors.length} 個錯誤`);
  else if (!pending) lines.push('結果：全部已是最新');
  else if (report.applied) lines.push(`結果：已套用 ${pending} 項變更`);
  else lines.push('結果：尚未寫入；確認清單後加上 --yes 套用');
  return `${lines.join('\n')}\n`;
}
```

- [ ] **Step 5: 建立 `sync-command.ts`**

```ts
/** @file studio sync 子指令：確認核准後依規範產生 AI 規則文件與 hook 設定；寫入只透過 applyPlan，最後才修改 git 設定。 */
import { chmodSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyPlan } from './apply';
import type { CliIo, CliOptions } from './cli-types';
import { createReader, listFiles, readHooksPath, setHooksPath } from './files';
import { preCommitPath } from './git-hook';
import { conventionsPath, recipesDirectory } from './lock';
import { approvalErrors, readRegularFile } from './project-io';
import { loadAllRecipes } from './recipes';
import { exitCodeOfSync, formatSyncText, type SyncReport } from './sync-report';
import { hooksPathLabel, planSync } from './sync';
import { parseConventions, type ConfigError } from './validation';

/** 執行 studio sync。 @param input 專案根目錄、參數與輸入輸出。 @returns 結束碼。 */
export function runSync({ root, options, io }: { root: string; options: CliOptions; io: CliIo }): number {
  const emit = (report: SyncReport) => {
    io.stdout(options.json ? `${JSON.stringify(report, null, 2)}\n` : formatSyncText({ report, color: io.color }));
    return exitCodeOfSync(report);
  };
  const fail = (errors: ConfigError[]) => emit({ enabled: false, targets: [], applied: false, errors });
  try {
    const conventionsText = readFileSync(join(root, conventionsPath), 'utf8');
    const parsed = parseConventions(conventionsText);
    if (!parsed.value) return fail(parsed.errors);
    const conventions = parsed.value;
    const listing = listFiles({ root });
    const unapproved = approvalErrors({ root, conventionsText, listing });
    if (unapproved.length) return fail(unapproved);
    const read = createReader({ root });
    const recipeFiles = new Map<string, string>();
    for (const path of listing.files) {
      if (!path.startsWith(recipesDirectory)) continue;
      const result = read(path);
      if ('text' in result) recipeFiles.set(path, result.text);
    }
    const recipes = loadAllRecipes({ files: recipeFiles, conventions }).recipes.map(item => item.recipe);
    const plan = planSync({ conventions, recipes, readText: path => readRegularFile({ root, path }), hooksPath: readHooksPath({ root }) });
    if (!plan) return emit({ enabled: false, targets: [], applied: false, errors: [] });
    const report: SyncReport = { enabled: true, targets: plan.targets, applied: false, errors: [] };
    if (!options.yes) return emit(report);
    if (plan.create.length || plan.edits.length) {
      const applied = applyPlan({ root, plan });
      if (!applied.ok) return emit({ ...report, errors: [{ path: '(寫入)', message: applied.message }] });
    }
    const hook = plan.targets.find(item => item.target === 'gitHook');
    if (hook && (hook.status === 'create' || hook.status === 'update')) chmodSync(join(root, preCommitPath), 0o755);
    const hooksPath = plan.targets.find(item => item.target === 'hooksPath');
    if (hooksPath?.status === 'create' && !setHooksPath({ root })) {
      return emit({ ...report, applied: true, errors: [{ path: hooksPathLabel, message: '檔案已寫入，但設定 core.hooksPath 失敗；請手動執行 git config core.hooksPath .studio/hooks' }] });
    }
    return emit({ ...report, applied: true });
  } catch (error) {
    if (options.debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    return fail([{ path: '(讀取)', message: '讀取規範或專案檔案失敗' }]);
  }
}
```

- [ ] **Step 6: 接上 `cli.ts`**

1. `cli-types.ts`：`CliOptions.command` 的型別改為 `'check' | 'lock' | 'new' | 'sync' | 'version' | 'help'`。
2. `cli.ts`：import 加入 `import { runSync } from './sync-command';`；`commandNames` 改為 `['check', 'lock', 'new', 'sync', 'version', 'help'] as const;`。
3. `parseArgs` 結尾的驗證改為：

```ts
  if (command !== 'check' && (options.changed || !options.commands)) return { error: '--changed、--no-commands 只能搭配 check 使用' };
  if (command !== 'check' && command !== 'new' && command !== 'sync' && options.json) return { error: '--json 只能搭配 check、new 或 sync 使用' };
  if (command !== 'new' && options.list) return { error: '--list 只能搭配 new 使用' };
  if (command !== 'new' && command !== 'sync' && options.yes) return { error: '--yes 只能搭配 new 或 sync 使用' };
```

4. `main` 的分派加入（在 `new` 之後）：

```ts
    if (options.command === 'sync') return runSync({ root, options, io });
```

5. `helpText` 的指令清單在 `new` 之後加入一行：

```
  sync             依規範產生 AGENTS.md／CLAUDE.md 區塊、Claude Code hook 與 pre-commit（先列出變更，加 --yes 才寫入）
```

並把 `--json` 那行改為 `  --json           輸出 JSON 報告（check、new、sync）`。

- [ ] **Step 7: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-sync-cli.test.ts tests/studio-kit-cli.test.ts tests/studio-kit-new-cli.test.ts && npm run check -w @workspace/studio-kit`
Expected: 全部 PASS；`tsc` 無錯誤。若既有 `parseArgs` 測試斷言舊錯誤訊息，更新為新訊息並在報告說明。

- [ ] **Step 8: Commit**

```bash
git add packages/studio-kit/src/sync-report.ts packages/studio-kit/src/sync-command.ts packages/studio-kit/src/files.ts packages/studio-kit/src/cli-types.ts packages/studio-kit/src/cli.ts tests/studio-kit-sync-cli.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 sync 子指令

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: `hook` 子指令與 `check --staged`

**Files:**
- Create: `packages/studio-kit/src/hook-command.ts`
- Modify: `packages/studio-kit/src/files.ts`（`stagedFiles`）
- Modify: `packages/studio-kit/src/cli-types.ts`、`packages/studio-kit/src/cli.ts`、`packages/studio-kit/src/bin.ts`
- Test: `tests/studio-kit-hook-cli.test.ts`

**Interfaces:**
- Consumes: `parseClaudeHookInput`（Task 2）；`readOptional`（Task 1）；`ruleLabels`、`buildReport`、`exitCodeOf`、`formatText`（report.ts）；`checkProject`、`runCommands`、`findRoot`、`listFiles`、`changedFiles`、`createReader`、`typeScriptLoader`
- Produces:
  - `files.ts`：`stagedFiles({ root }: { root: string }): string[] | 'no-git' | 'git-error'`
  - `hook-command.ts`：`hookNames = ['claude-post-edit', 'claude-stop'] as const`、`type HookName`、`runHook({ name, io, debug }: { name: HookName; io: CliIo; debug: boolean }): Promise<number>`
  - `CliOptions` 增加 `staged: boolean`、`hookName?: string`，`command` 增加 `'hook'`

- [ ] **Step 1: 寫失敗的測試**

`tests/studio-kit-hook-cli.test.ts`：

```ts
/** @file 打包 studio.mjs 後驗證 Claude Code hook 子指令（stdin JSON、結束碼 0／1／2）、check --staged 與相關參數解析。測試只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildStudio } from '../packages/studio-kit/build.mjs';
import { parseArgs } from '../packages/studio-kit/src/cli';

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

/** 執行打包後的 CLI，可提供 stdin。 @param input 工作目錄、參數與 stdin。 @returns 結束碼與輸出。 */
function cli({ cwd, args, input = '' }: { cwd: string; args: string[]; input?: string }) {
  const result = spawnSync(process.execPath, [studio, ...args], { cwd, input, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
/** 以固定身分執行 git。 @param input 工作目錄與參數。 */
function git({ cwd, args }: { cwd: string; args: string[] }) {
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
}
/** 建立已 lock、要求 src 下檔名為 kebab-case 的暫存專案。 @param files 其他檔案。 @returns 專案根目錄。 */
async function project(files: Record<string, string> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'studio-hook-'));
  temps.push(root);
  const all = { '.studio/conventions.json': JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }] }), ...files };
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  assert.equal(cli({ cwd: root, args: ['lock'] }).status, 0);
  return root;
}

test('claude-post-edit：違規檔案回 2 並回饋，合規、專案外、.studio 內與沒有路徑都回 0', async () => {
  const root = await project({ 'src/Bad.ts': '', 'src/good.ts': '' });
  const edit = (filePath: string) => cli({ cwd: tmpdir(), args: ['hook', 'claude-post-edit'], input: JSON.stringify({ cwd: root, tool_name: 'Edit', tool_input: { file_path: filePath } }) });
  const bad = edit(join(root, 'src/Bad.ts'));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /src\/Bad\.ts/);
  assert.match(bad.stderr, /命名/);
  assert.equal(edit(join(root, 'src/good.ts')).status, 0);
  assert.equal(edit('src/good.ts').status, 0);
  assert.equal(edit(join(tmpdir(), 'Outside.ts')).status, 0);
  assert.equal(edit(join(root, '.studio/conventions.json')).status, 0);
  assert.equal(cli({ cwd: root, args: ['hook', 'claude-post-edit'], input: JSON.stringify({ cwd: root }) }).status, 0);
});

test('claude-stop：重試時放行，發現問題回 2，無效輸入回 1', async () => {
  const root = await project({ 'src/Bad.ts': '' });
  assert.equal(cli({ cwd: root, args: ['hook', 'claude-stop'], input: JSON.stringify({ cwd: root, stop_hook_active: true }) }).status, 0);
  const blocked = cli({ cwd: root, args: ['hook', 'claude-stop'], input: JSON.stringify({ cwd: root }) });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /src\/Bad\.ts/);
  assert.equal(cli({ cwd: root, args: ['hook', 'claude-stop'], input: 'not json' }).status, 1);
  const clean = await project({ 'src/good.ts': '' });
  assert.equal(cli({ cwd: clean, args: ['hook', 'claude-stop'], input: JSON.stringify({ cwd: clean }) }).status, 0);
});

test('check --staged 只檢查暫存區中的檔案；沒有 git 時結束碼 2', async () => {
  const root = await project({ 'src/good.ts': '' });
  assert.equal(cli({ cwd: root, args: ['check', '--staged'] }).status, 2);
  git({ cwd: root, args: ['init', '-q'] });
  git({ cwd: root, args: ['add', '-A'] });
  git({ cwd: root, args: ['commit', '-qm', 'init'] });
  await writeFile(join(root, 'src/StagedBad.ts'), '');
  await writeFile(join(root, 'src/UnstagedBad.ts'), '');
  git({ cwd: root, args: ['add', 'src/StagedBad.ts'] });
  const { status, stdout } = cli({ cwd: root, args: ['check', '--staged', '--json'] });
  assert.equal(status, 1);
  assert.deepEqual(JSON.parse(stdout).findings.map((finding: { path: string }) => finding.path), ['src/StagedBad.ts']);
});

test('參數解析：hook 需要名稱、--staged 只能搭配 check 且不能與 --changed 同時使用', () => {
  const hook = parseArgs(['hook', 'claude-stop']);
  assert.ok(!('error' in hook) && hook.command === 'hook' && hook.hookName === 'claude-stop');
  for (const argv of [['hook'], ['hook', 'unknown'], ['check', '--staged', '--changed'], ['lock', '--staged'], ['sync', '--list']]) {
    assert.ok('error' in parseArgs(argv), argv.join(' '));
  }
  assert.ok(!('error' in parseArgs(['sync', '--yes', '--json'])));
});
```

- [ ] **Step 2: 執行測試確認失敗**

Run: `node --import tsx --test tests/studio-kit-hook-cli.test.ts`
Expected: FAIL（`hook` 為不認得的指令）。

- [ ] **Step 3: `files.ts` 加入 `stagedFiles`**

```ts
/** 取得暫存區中的檔案（相對於專案根目錄，不含刪除的檔案）。 @param input 專案根目錄。 @returns 檔案清單；no-git 表示不是 git repo，git-error 表示 git 指令失敗。 */
export function stagedFiles({ root }: { root: string }): string[] | 'no-git' | 'git-error' {
  if (!git({ root, args: ['rev-parse', '--is-inside-work-tree'] })) return 'no-git';
  const staged = git({ root, args: ['diff', '--cached', '--name-only', '--relative', '-z', '--diff-filter=d'] });
  return staged ? splitNul(staged).sort() : 'git-error';
}
```

- [ ] **Step 4: 建立 `hook-command.ts`**

```ts
/** @file Claude Code hook 子指令：編輯後只檢查該檔、結束回合前檢查變動檔案；以結束碼 2 把問題回饋給 AI，工具本身錯誤以結束碼 1 回報且不擋 AI。只讀取，不寫入。 */
import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { CliIo } from './cli-types';
import { runCommands } from './commands';
import { checkProject, type EngineResult } from './engine';
import { changedFiles, createReader, findRoot, listFiles, typeScriptLoader } from './files';
import { conventionsPath, lockPath } from './lock';
import { readOptional } from './project-io';
import { buildReport, exitCodeOf, formatText, ruleLabels } from './report';
import { parseClaudeHookInput, type ClaudeHookInput } from './validation';
import { toolVersion } from './version';

/** 支援的 hook 名稱。 */
export const hookNames = ['claude-post-edit', 'claude-stop'] as const;
/** 單一 hook 名稱。 */
export type HookName = (typeof hookNames)[number];
/** 編輯後回饋的問題上限，避免訊息過長。 */
const maxFeedback = 20;

/** 以指定的變動範圍執行引擎。 @param input 專案根目錄與變動清單（null 為完整檢查）。 @returns 引擎結果。 */
function runEngine({ root, changed }: { root: string; changed: string[] | null }): EngineResult {
  const listing = listFiles({ root });
  return checkProject({
    conventionsText: readFileSync(join(root, conventionsPath), 'utf8'),
    lockText: readOptional(join(root, lockPath)),
    files: listing.files,
    skipped: listing.skipped,
    read: createReader({ root }),
    changed,
    loadTypeScript: typeScriptLoader({ root }),
  });
}

/** 編輯後：只檢查剛編輯的檔案，只回報該檔的未核准問題。 @param input 專案根目錄、hook 輸入與輸入輸出。 @returns 結束碼。 */
function postEdit({ root, input, io }: { root: string; input: ClaudeHookInput; io: CliIo }): number {
  const filePath = input.tool_input?.file_path;
  if (!filePath) return 0;
  const target = relative(root, resolve(input.cwd ?? root, filePath)).split(sep).join('/');
  if (!target || target.startsWith('..') || isAbsolute(target) || target === '.studio' || target.startsWith('.studio/')) return 0;
  const result = runEngine({ root, changed: [target] });
  if (result.configErrors.length) {
    io.stderr(`studio：規範設定有誤，請告知負責人：\n${result.configErrors.map(error => `  ${error.path}：${error.message}`).join('\n')}\n`);
    return 2;
  }
  const problems = result.findings.filter(finding => finding.path === target && !finding.exception);
  if (!problems.length) return 0;
  const lines = problems.slice(0, maxFeedback).map(finding => `  ${ruleLabels[finding.rule]}  ${finding.path}${finding.line ? `:${finding.line}` : ''}  ${finding.message}`);
  io.stderr(`studio 檢查發現 ${target} 不符合專案規範，請修正：\n${lines.join('\n')}\n`);
  return 2;
}

/** 結束回合前：檢查變動檔案並執行標記 changed 的外部指令；這次結束若是被擋下後的重試則放行。 @param input 專案根目錄、hook 輸入與輸入輸出。 @returns 結束碼。 */
async function stop({ root, input, io }: { root: string; input: ClaudeHookInput; io: CliIo }): Promise<number> {
  if (input.stop_hook_active) return 0;
  const listing = listFiles({ root });
  let changed: string[] | null = null;
  if (listing.git) {
    const result = changedFiles({ root });
    if (Array.isArray(result)) changed = result;
    else if (result === 'all') changed = listing.files;
  }
  const result = runEngine({ root, changed });
  const commands = result.conventions && changed ? await runCommands({ commands: result.conventions.commands, root, changedMode: true }) : [];
  const report = buildReport({ result, commands, mode: changed ? 'changed' : 'full', toolVersion });
  if (exitCodeOf(report) === 0) return 0;
  io.stderr(`studio 檢查未通過，請修正後再結束：\n${formatText({ report, color: false })}`);
  return 2;
}

/** 執行 hook：讀取 stdin JSON、找專案根目錄後分派；找不到規範時放行。 @param input hook 名稱、輸入輸出與是否輸出堆疊。 @returns 結束碼。 */
export async function runHook({ name, io, debug }: { name: HookName; io: CliIo; debug: boolean }): Promise<number> {
  try {
    const input = parseClaudeHookInput(io.readStdin?.() ?? '');
    if (!input) {
      io.stderr('studio hook：無法解析 Claude Code 傳入的資料，未阻擋本次操作\n');
      return 1;
    }
    const root = findRoot({ start: input.cwd ?? io.cwd });
    if (!root) return 0;
    return name === 'claude-post-edit' ? postEdit({ root, input, io }) : await stop({ root, input, io });
  } catch (error) {
    io.stderr('studio hook 發生未預期的錯誤，未阻擋本次操作\n');
    if (debug) io.stderr(`${error instanceof Error ? error.stack : String(error)}\n`);
    return 1;
  }
}
```

- [ ] **Step 5: 接上 `cli.ts`、`cli-types.ts`、`bin.ts`**

1. `cli-types.ts`：`command` 型別加入 `'hook'`；在 `CliOptions` 加入：

```ts
  /** check：只檢查 git 暫存區的檔案（pre-commit 使用）。 */ staged: boolean;
  /** hook：要執行的 hook 名稱。 */ hookName?: string;
```

2. `cli.ts`：
   - import 加入 `import { hookNames, runHook, type HookName } from './hook-command';`，`files` 的 import 加入 `stagedFiles`。
   - `commandNames` 加入 `'hook'`。
   - `parseArgs` 初始 `options` 加入 `staged: false`；迴圈中在 `--changed` 判斷之後加入 `else if (arg === '--staged') options.staged = true;`；在 `else if (named === 'new') ...` 之前加入：

```ts
    else if (named === 'hook' && !arg.startsWith('-') && options.hookName === undefined) options.hookName = arg;
```

   - `parseArgs` 結尾驗證（在既有驗證之後）加入：

```ts
  if (command !== 'check' && options.staged) return { error: '--staged 只能搭配 check 使用' };
  if (options.staged && options.changed) return { error: '--staged 與 --changed 不可同時使用' };
  if (command === 'hook' && !(hookNames as readonly string[]).includes(options.hookName ?? '')) return { error: `用法：studio hook ${hookNames.join('|')}` };
```

   - `runCheck` 中，在 `if (options.changed) { ... }` 之後加入：

```ts
  if (options.staged) {
    const staged = stagedFiles({ root });
    if (staged === 'no-git') {
      io.stderr('--staged 需要 git，這個資料夾不是 git repo\n');
      return 2;
    }
    if (staged === 'git-error') {
      io.stderr('無法取得 git 暫存區清單，請確認 git 可正常執行\n');
      return 2;
    }
    changed = staged;
  }
```

     並把 `runCommands` 的 `changedMode: options.changed` 改為 `changedMode: options.changed || options.staged`，`buildReport` 的 `mode: options.changed ? 'changed' : 'full'` 改為 `mode: options.changed || options.staged ? 'changed' : 'full'`。
   - `main` 中，在 `if (options.command === 'help') { ... }` 之後、`try` 之前加入：

```ts
  if (options.command === 'hook') return runHook({ name: options.hookName as HookName, io, debug: options.debug });
```

   - `helpText`：指令清單加入 `  hook             給 Claude Code 呼叫的自動檢查（claude-post-edit、claude-stop），由 studio sync 設定`；選項加入 `  --staged         只檢查 git 暫存區的檔案（check，pre-commit 使用）`；已知限制段落後加入一行 `--staged 檢查的是工作目錄中的檔案內容，不是暫存區版本。`

3. `bin.ts`：檔頭之後加入 `import { readFileSync } from 'node:fs';`，`io` 物件加入：

```ts
      readStdin: () => readFileSync(0, 'utf8'),
```

- [ ] **Step 6: 執行測試與型別檢查**

Run: `node --import tsx --test tests/studio-kit-hook-cli.test.ts tests/studio-kit-cli.test.ts tests/studio-kit-sync-cli.test.ts && npm run check -w @workspace/studio-kit`
Expected: 全部 PASS；`tsc` 無錯誤。

- [ ] **Step 7: Commit**

```bash
git add packages/studio-kit/src/hook-command.ts packages/studio-kit/src/files.ts packages/studio-kit/src/cli-types.ts packages/studio-kit/src/cli.ts packages/studio-kit/src/bin.ts tests/studio-kit-hook-cli.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 加入 Claude Code hook 子指令與 check --staged

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 9: 範例專案的 sync 驗證

**Files:**
- Modify: `tests/studio-kit-fixtures.test.ts`（檔尾新增兩個測試）

**Interfaces:**
- Consumes: 打包後的 CLI（`buildStudio`）、`lock`／`sync`／`check`

- [ ] **Step 1: 在檔尾加入測試**

（該檔已 import `spawnSync`、`readFileSync`、`cp`、`writeFile`、`join`、`buildStudio`，並有 `temp(prefix)`；缺少的 import 請補上，例如 `execFileSync`、`statSync`。）

```ts
/** 在暫存副本的 conventions.json 加入 sync 設定，模擬負責人啟用 sync。 @param root 專案根目錄。 */
async function enableSync(root: string) {
  const path = join(root, '.studio/conventions.json');
  await writeFile(path, `${JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), sync: {} }, null, 2)}\n`);
}

test('NestJS 範例：啟用 sync 後產生 AI 規則文件與 hook，check 通過，再次 sync 全部已是最新', async () => {
  const { outfile } = await buildStudio({ outfile: join(await temp('studio-build-'), 'studio.mjs') });
  const root = await temp('studio-nest-sync-');
  await cp('tests/fixtures/studio-kit/nest-recipes', root, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: root });
  await enableSync(root);
  /** 在範例專案執行打包後的 CLI。 @param args 參數。 @returns 結束碼與輸出。 */
  const run = (args: string[]) => spawnSync(process.execPath, [outfile, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  assert.equal(run(['lock']).status, 0);
  const synced = run(['sync', '--yes']);
  assert.equal(synced.status, 0, synced.stdout);
  const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
  assert.match(agents, /### 可用範本\n- api-module：NestJS API 模組/);
  assert.match(agents, /- api-controllers（`apps\/api\/src\/\*\*\/\*\.controller\.ts`）：HTTP 端點，只處理請求與回應\n {2}- 不可引用 api-repositories/);
  assert.equal(execFileSync('git', ['config', '--get', 'core.hooksPath'], { cwd: root, encoding: 'utf8' }).trim(), '.studio/hooks');
  assert.ok(statSync(join(root, '.studio/hooks/pre-commit')).mode & 0o111);
  const check = run(['check']);
  assert.equal(check.status, 0, check.stdout);
  const again = JSON.parse(run(['sync', '--json']).stdout);
  assert.deepEqual(again.targets.map((item: { status: string }) => item.status), ['unchanged', 'unchanged', 'unchanged', 'unchanged', 'unchanged']);
});

test('ASP.NET Core 範例：啟用 sync 後 check 通過（含外部指令），沒有 git 時略過 hooksPath', async () => {
  const { outfile } = await buildStudio({ outfile: join(await temp('studio-build-'), 'studio.mjs') });
  const root = await temp('studio-aspnet-sync-');
  await cp('tests/fixtures/studio-kit/aspnet-api', root, { recursive: true });
  await enableSync(root);
  /** 在範例專案執行打包後的 CLI。 @param args 參數。 @returns 結束碼與輸出。 */
  const run = (args: string[]) => spawnSync(process.execPath, [outfile, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  assert.equal(run(['lock']).status, 0);
  const synced = JSON.parse(run(['sync', '--yes', '--json']).stdout);
  assert.equal(synced.targets.at(-1).status, 'skipped');
  assert.match(readFileSync(join(root, 'AGENTS.md'), 'utf8'), /- api-feature：ASP\.NET Core API 功能\n {2}- --kind read\|crud（預設 read）/);
  const check = run(['check']);
  assert.equal(check.status, 0, check.stdout);
});
```

- [ ] **Step 2: 執行測試**

Run: `node --import tsx --test tests/studio-kit-fixtures.test.ts`
Expected: 全部 PASS（既有 4 個 + 新增 2 個）。若 AGENTS.md 的斷言與實際格式不符，先確認實際輸出符合 Task 3 的格式，再修正斷言中的正規式（不要改產生器）。

- [ ] **Step 3: Commit**

```bash
git add tests/studio-kit-fixtures.test.ts
git commit -m "$(cat <<'EOF'
studio-kit 範例專案加入 sync 驗證

Co-Authored-By: Claude <noreply@anthropic.com>
EOF
)"
```

---

### Task 10: 全面驗證

- [ ] **Step 1: 執行 repo 規定的三項驗證**

Run: `npm run check && npm run build && npm test`
Expected: 三項都成功，`npm test` 0 失敗。

- [ ] **Step 2: 實際模擬 Claude Code hook 呼叫**

```bash
SMOKE=$(mktemp -d) && cp -R tests/fixtures/studio-kit/nest-recipes/. "$SMOKE/" && cp packages/studio-kit/dist/studio.mjs "$SMOKE/.studio/" && (cd "$SMOKE" && git init -q && node -e "const f='.studio/conventions.json';const c=JSON.parse(require('fs').readFileSync(f,'utf8'));c.sync={};require('fs').writeFileSync(f,JSON.stringify(c,null,2))" && node .studio/studio.mjs lock && node .studio/studio.mjs sync --yes && printf 'export const x: any = 1;\n' > apps/api/src/Bad.ts && echo "{\"cwd\":\"$SMOKE\",\"tool_input\":{\"file_path\":\"$SMOKE/apps/api/src/Bad.ts\"}}" | CLAUDE_PROJECT_DIR="$SMOKE" sh -c "$(node -e "console.log(JSON.parse(require('fs').readFileSync('.claude/settings.json','utf8')).hooks.PostToolUse[0].hooks[0].command)")"; echo "exit=$?"); rm -rf "$SMOKE"
```

Expected: stderr 列出 `apps/api/src/Bad.ts` 的命名、檔頭與禁止寫法問題，`exit=2`。

- [ ] **Step 3: 確認工作區乾淨**

Run: `git status --short`
Expected: 沒有輸出。

# 子專案 4：Studio 整合 studio-kit 實作計畫

> 設計文件：`docs/superpowers/specs/2026-11-23-studio-integration-design.md`。本計畫依賴它的決定，實作時若發現與設計衝突，先停下回報，不自行改設計。

**分支**：`feat/studio-integration`（疊在 `feat/studio-kit-sync` 之上）。**語言**：註解、錯誤訊息、commit 訊息用繁體中文；識別字用英文。**程式規範**：遵守根目錄 `AGENTS.md`（檔頭 `@file`、JSDoc、多參數具名物件、`strict`、不用 `any`）。**驗證指令**：

```bash
npm run check
npm run build
npm test
```

單一測試檔：`node --import tsx --test tests/<檔名>.test.ts`。每個任務結束都要通過 `npm run check` 與該任務的測試，並各自 commit（訊息結尾加 `Co-Authored-By` 行，依 session 指示）。**不要使用 `git stash`。**

## 共用背景（每個任務都適用）

- studio-kit 已有子指令：`check [--json] [--no-commands]`、`lock`、`sync [--yes]`、`new --list --json`、`new <範本> <名稱> [--參數 值] --json [--yes]`；`--root <path>` 指定專案根目錄；結束碼 0／1／2，`--json` 在 0／1／2 時都輸出 JSON。
- `buildStudio({ outfile })` 在 `packages/studio-kit/build.mjs`，測試可建置到暫存位置（參考 `tests/studio-kit-cli.test.ts` 的用法）。
- 測試的 git 子程序環境用 `tests/studio-kit-test-env.ts` 的 `isolatedEnv()`。
- API 呼叫 runner 一律用 `apps/api/src/runner.ts` 的 `rpc({ method, params })`；runner 在 `apps/runner/src/main.ts` 的 `/rpc` 路由依 `body.method` 分派。
- Runner 安全錯誤訊息規則：只回傳不含路徑、憑證、SQL 的訊息（見 `main.ts` 現有 `safe` 做法）。

## 檔案結構總覽

| 動作 | 路徑 |
|---|---|
| 修改 | `packages/studio-kit/src/validation.ts`、`agents-doc.ts`、`files.ts` |
| 新增 | `apps/runner/src/studio-runner.ts`、`project-builder.ts`、`project-studio.ts` |
| 修改 | `apps/runner/src/blueprint-writer.ts`（縮減）、`main.ts` |
| 修改 | `scripts/local-files/store.mjs`（可見的點開頭檔案） |
| 改寫 | `blueprints/astro-nestjs/**` |
| 新增 | `apps/api/src/project-fs.ts` |
| 修改 | `apps/api/src/blueprint-validation.ts`、`blueprints.ts`、`project-blueprints.ts`、`workspace.service.ts`、`controller.ts`、`validation.ts`、`db.ts` |
| 修改 | `apps/web/src/components/ProjectBlueprint.tsx`、`BlueprintPublishing.tsx`、`api.ts` |
| 刪除 | `apps/api/src/blueprint-audit.ts`、`ui-duplication.ts`、`tests/ui-duplication.test.ts` |
| 修改 | `Dockerfile`、`.env.example`、`README.md` |
| 新增／改寫測試 | `tests/blueprint-test-utils.ts`、`tests/runner-studio.test.ts`、`tests/runner-project.test.ts`、`tests/blueprints.test.ts`（重寫）、studio-kit 既有測試補充 |

---

## Task 1：studio-kit 新增 `guidelines` 並同步到 AGENTS.md

**檔案**：`packages/studio-kit/src/validation.ts`、`agents-doc.ts`；測試 `tests/studio-kit-validation.test.ts`、`tests/studio-kit-agents-doc.test.ts`（在既有檔案追加）。

- [ ] **Step 1：schema**。在 `validation.ts` 的 `conventionsSchema` 之前新增：

```ts
/** 一項開發準則：由藍圖依所選能力寫入，sync 會輸出到 AGENTS.md「開發準則」段落。 */
const guidelineSchema = z.strictObject({
  id: slug,
  name: z.string().min(1).max(80),
  rules: z.array(z.string().min(1).max(600)).max(20).default([]),
  verification: z.array(z.string().min(1).max(240)).max(10).default([]),
});
```

在 `conventionsSchema` 的 `description` 後加入 `guidelines: z.array(guidelineSchema).max(32).default([]),`（每個欄位維持既有的繁中 JSDoc 風格，檔案原本在欄位上沒有逐欄註解就不必加）。`schemaVersion` 不變。

- [ ] **Step 2：agents-doc**。在 `renderAgentsBody` 的「說明」段之後、「分層」段之前加入：

```ts
section({ title: '開發準則', items: conventions.guidelines.flatMap(guideline => [
  `- ${oneLine(guideline.name)}`,
  ...guideline.rules.map(rule => `  - ${oneLine(rule)}`),
  ...guideline.verification.map(check => `  - 驗證：${oneLine(check)}`),
]) });
```

- [ ] **Step 3：測試（先寫、先看失敗）**：
  - validation：`guidelines` 預設 `[]`；合法項目通過；`id` 非 slug、`rules` 超過 20 項、未知欄位被拒；
  - agents-doc：有 guidelines 時輸出 `### 開發準則` 且位置在「說明」之後、「分層」之前；縮排格式與設計文件第 1(a) 節完全一致；換行收成空白；沒有 guidelines 時不出現該標題；同一輸入輸出逐字相同。
  - sync 過期偵測：既有 `tests/studio-kit-sync.test.ts` 的情境補一條：修改 guidelines 後未重新 sync，`check` 回報 `sync` 規則問題。
- [ ] **Step 4**：`npm run check -w packages/studio-kit`，並跑上述測試檔，全過。
- [ ] **Step 5**：commit「studio-kit 新增 guidelines 並同步到開發準則段落」。

---

## Task 2：studio-kit 受信任的 TypeScript 載入

**檔案**：`packages/studio-kit/src/files.ts`；測試 `tests/studio-kit-host.test.ts`（既有檔追加）。

- [ ] **Step 1**：改 `typeScriptLoader`：

```ts
export function typeScriptLoader({ root }: { root: string }): (directories: string[]) => TypeScriptApi | null {
  /** 由執行環境指定的受信任位置；設定後完全不查專案內的 node_modules，防止專案放入假的 typescript。 */
  const trusted = process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR;
  return directories => {
    if (trusted) {
      try {
        return createRequire(join(trusted, 'noop.js'))('typescript') as TypeScriptApi;
      } catch {
        return null;
      }
    }
    for (const directory of directories) { /* 原有迴圈不變 */ }
    return null;
  };
}
```

更新函式 JSDoc 說明這個環境變數的用途與原因。

- [ ] **Step 2：測試**（用暫存資料夾，不實際 build CLI，直接測函式）：
  - 沒設環境變數：能從專案目錄載入（放一個假的最小 `node_modules/typescript/index.js` 匯出 `{ marker: 1 }`，載入結果含 `marker`）；
  - 設了 `STUDIO_TRUSTED_TYPESCRIPT_DIR` 指向另一個含真 `typescript` 的資料夾（用 repo 根目錄）：載入結果是真的 TypeScript（有 `createSourceFile`），**不是**專案內的假模組；
  - 設了但指向不存在的位置：回傳 `null`，不 fallback 到專案。
  - 測試結束還原環境變數。
- [ ] **Step 3**：`npm run check -w packages/studio-kit`、測試通過。
- [ ] **Step 4**：commit「studio-kit 可指定受信任的 TypeScript 載入位置」。

---

## Task 3：runner 執行 studio.mjs 的核心與建案

**檔案**：新增 `apps/runner/src/studio-runner.ts`、`apps/runner/src/project-builder.ts`；縮減 `apps/runner/src/blueprint-writer.ts`；新增 `tests/blueprint-test-utils.ts`、`tests/runner-studio.test.ts`。**此任務先不接 `main.ts`。**

### `studio-runner.ts`

```ts
/** @file 在沙盒外執行映像內受信任的 studio.mjs 與 git；專案資料夾內容一律視為不可信，所以只執行映像內的程式並限縮環境變數。 */
import { execFile } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

/** 可直接回報給使用者的錯誤；訊息不含路徑、憑證或內部細節。 */
export class SafeError extends Error {}

/** 子程序執行結果；code 為 -1 代表逾時、輸出過大或無法啟動。 */
export interface RunResult { code: number; stdout: string; stderr: string }

/** 取得 studio.mjs 位置；找不到時明確提示建置方式。 @returns 絕對路徑。 */
export async function studioBinary(): Promise<string> {
  const path = resolve(process.env.STUDIO_BIN ?? '/app/studio/studio.mjs');
  try { await access(path); } catch { throw new SafeError('找不到 studio.mjs，請先建置 studio-kit 並設定 STUDIO_BIN'); }
  return path;
}

/** 子程序專用的環境變數：只含執行所需項目，不含 RUNNER_SECRET 與 Codex 憑證；git 設定一律由此覆寫，不信任專案內 .git/config。 @param input 暫存 HOME。 @returns 環境變數。 */
export function studioEnv({ home }: { home: string }): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: home, NO_COLOR: '1',
    STUDIO_TRUSTED_TYPESCRIPT_DIR: process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR ?? process.cwd(),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_OPTIONAL_LOCKS: '0',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false',
  };
}

/** 以限縮環境執行指令，結束後清除暫存 HOME。 @param input 指令、參數、工作目錄與逾時。 @returns 結果。 */
export async function runSafe({ command, args, cwd, timeoutMs }: { command: string; args: string[]; cwd: string; timeoutMs: number }): Promise<RunResult> {
  const home = await mkdtemp(resolve(tmpdir(), 'studio-home-'));
  try {
    return await new Promise<RunResult>(done => execFile(command, args, { cwd, env: studioEnv({ home }), timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => done({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout: String(stdout), stderr: String(stderr) })));
  } finally { await rm(home, { recursive: true, force: true }); }
}

/** 執行 studio.mjs 子指令。 @param input 專案根目錄、參數與逾時（預設 60 秒）。 @returns 結果。 */
export async function runStudio({ root, args, timeoutMs = 60_000 }: { root: string; args: string[]; timeoutMs?: number }): Promise<RunResult> {
  return runSafe({ command: process.execPath, args: [await studioBinary(), ...args, '--root', root], cwd: root, timeoutMs });
}

/** 解析 --json 輸出；不是合法 JSON 物件時回傳 null。 @param text 標準輸出。 @returns 物件或 null。 */
export function parseJson<T>(text: string): T | null {
  try { const value = JSON.parse(text); return value && typeof value === 'object' ? value as T : null; } catch { return null; }
}
```

> `--root` 必須放在子指令之後也能被 studio 接受；實作時用 `node dist/studio.mjs check --root <dir>` 實際確認，若 CLI 要求放前面則調整順序。

### `project-builder.ts`

規格（程式請依下列介面與步驟寫，註解與錯誤訊息用繁體中文）：

```ts
/** 檔案清單 schema：沿用 blueprint-writer 的路徑規則（每段 /^[a-zA-Z0-9._-]+$/、無 . 與 ..、≤ 240 字、單檔 ≤ 640 KiB、1～200 個），另外拒絕保留路徑：`.studio/lock.json`、`.studio/studio.mjs`、`.studio/hooks/` 底下任何檔案、`.git` 底下任何檔案（以小寫比對）。 */
export const filesSchema; 
export const createInputSchema = z.object({ sessionId: z.uuid(), files: filesSchema }).strict();
export const verifyInputSchema = z.object({ files: filesSchema }).strict();

/** 在 dir 內依序：寫檔（wx）→ 複製 studio.mjs 到 .studio/studio.mjs → git init --initial-branch=main → studio lock → studio sync --yes → studio check --no-commands（結束碼必須 0）。任一步失敗丟 SafeError，訊息為「藍圖建置失敗（<步驟>）：<studio 輸出前 1200 字>」。 */
export async function buildProject({ dir, files }: { dir: string; files: Array<{ path: string; text: string }> }): Promise<void>;

/** 建案：驗證輸入 → 確認 session 資料夾與 project 不存在 → 在 session 資料夾內 mkdtemp(.blueprint-) → buildProject → 再次確認 project 不存在後 rename 為 project → finally 刪除暫存。沿用現有 writeBlueprint 的工作區 realpath 檢查（工作區、session 資料夾都不可為連結）。 @returns { files: number } */
export async function createProject({ workspace, value }): Promise<{ files: number }>;

/** 發布前試建：在 os.tmpdir() 的暫存資料夾走 buildProject，再執行 `new --list --json`；list 的 errors 非空視為失敗。最後一律刪除暫存。 @returns { recipes: Array<{ id; name; description; params }> } */
export async function verifyBlueprint({ value }): Promise<{ recipes: RecipeEntry[] }>;
```

- `buildProject` 的 studio 輸出整理：`lock`／`sync`／`check` 失敗時取 `stdout || stderr`，截到 1200 字；不得附上 `dir` 的絕對路徑（用 `replaceAll(dir, '<專案>')` 處理輸出）。
- git 指令用 `runSafe({ command: 'git', ... })`。`git init` 後不要 commit。
- 縮減 `blueprint-writer.ts`：移除 `writeBlueprint` 與 `mode`；只保留（並匯出）`filesSchema` 所需的路徑規則與一個 `writeFiles({ dir, files })`（逐檔 `mkdir recursive` + `writeFile wx`）給 `project-builder` 用。若檔案縮到不值得獨立存在，可把內容併入 `project-builder.ts` 並刪除 `blueprint-writer.ts`（同時更新 `main.ts` 的 import 在 Task 4 處理）。

### `tests/blueprint-test-utils.ts`

匯出 `readTree({ dir, exclude })`（遞迴讀取資料夾成 `{ path, text }[]`，POSIX 路徑，跳過 `exclude` 前綴與 `.git`）、`buildTestStudio()`（用 `buildStudio` 建到暫存資料夾並設定 `process.env.STUDIO_BIN`，快取結果只建一次）、`tempWorkspace()`（realpath 後的暫存資料夾與清除函式）。

### `tests/runner-studio.test.ts`（先寫測試）

以 `tests/fixtures/studio-kit/nest-recipes` 為範本來源（排除 `.studio/lock.json`、`.studio/studio.mjs`、`.studio/hooks`）：

1. `createProject` 成功：`project/` 內有 `.studio/studio.mjs`、`.studio/lock.json`、`.studio/hooks/pre-commit`、`.git`、AGENTS.md 含管理區塊；`git config core.hooksPath` 為 `.studio/hooks`；session 資料夾內沒有殘留 `.blueprint-*`。
2. 再次 `createProject` 同一 session：拒絕（「專案工作區已存在」）。
3. 範本有問題（例如把 conventions.json 換成非法 JSON）：`createProject` 拋出 `SafeError`、不留下 `project/` 與暫存資料夾；訊息含「藍圖建置失敗」且**不含**暫存資料夾絕對路徑。
4. 檔案清單含 `.studio/lock.json`、`.studio/hooks/pre-commit`、`.git/config`、`.GIT/x` 任一：schema 拒絕。
5. `verifyBlueprint`：成功回傳 recipes（含 `api-module`、`ui-component`）；故意刪掉某 recipe 的樣板檔案（recipe.json 在、`controller.ts.tpl` 不在）→ 失敗；成功與失敗都不在 `os.tmpdir()` 留下 `blueprint-verify-*`。
6. **安全：環境變數**：呼叫 `studioEnv({ home: 'x' })`，確認不含 `RUNNER_SECRET`、`CODEX_HOME`、`DB_PASSWORD`（先在測試中設定這些變數），且含 `GIT_CONFIG_KEY_0=core.fsmonitor`。
7. **安全：假的 typescript**：`createProject` 後，在 `project/node_modules/typescript/` 放 `index.js`（內容：`require('node:fs').writeFileSync(<標記檔>, 'x'); module.exports = {};`）與 `package.json`（`{"name":"typescript","main":"index.js"}`）；直接呼叫 `runStudio({ root: project, args: ['check', '--json', '--no-commands'] })`，斷言標記檔不存在，且報告仍能偵測到 fixture 內的邊界違規（先在 project 新增一個違反 `api-controllers` 邊界的 import，證明真正的 TypeScript 有被載入）。
8. **安全：.git/config**：在 `project/.git/config` 加入 `[core]\n\tfsmonitor = <會寫標記檔的腳本絕對路徑>`，執行 `runStudio` 的 `check`，標記檔不存在。（目前 check 不一定會觸發 fsmonitor，這是防回歸的測試，註明原因。）
9. **安全：使用映像內的 studio.mjs**：把 `project/.studio/studio.mjs` 改寫成寫標記檔的腳本，`runStudio` 後標記檔不存在。
10. 逾時：以 `runSafe({ command: process.execPath, args: ['-e', 'setTimeout(()=>{},5000)'], cwd, timeoutMs: 200 })` 回傳 `code === -1`。

- [ ] 實作，執行 `node --import tsx --test tests/runner-studio.test.ts` 全過、`npm run check -w apps/runner` 通過。
- [ ] commit「runner 新增受限環境執行 studio 與建案流程」。

---

## Task 4：runner 驗收、功能清單與功能骨架，並接上 `main.ts`

**檔案**：新增 `apps/runner/src/project-studio.ts`；修改 `main.ts`；測試 `tests/runner-project.test.ts`。

### `project-studio.ts`

```ts
/** 取得已建案專案的根目錄：workspace/<sessionId>/project，工作區與專案資料夾都必須是真實資料夾（realpath 相同且非連結）。找不到丟 SafeError('找不到有效的專案工作區')。 */
export async function projectRoot({ workspace, sessionId }): Promise<string>;

/** 驗收：`check --json --no-commands`。結束碼 0、1、2 且輸出為 JSON 物件時回傳報告；其他情況丟 SafeError('無法完成架構驗收，請確認專案存在且檔案在檢查上限內')。輸出超過 1 MiB 視為失敗。 */
export async function checkProject({ workspace, sessionId }): Promise<object>;

/** 列出專案 recipes：`new --list --json`，回傳 { recipes, errors }。 */
export async function listRecipes({ workspace, sessionId }): Promise<{ recipes: RecipeEntry[]; errors: unknown[] }>;

/** 預覽或套用功能骨架。 */
export async function runNew({ workspace, sessionId, recipe, name, params, digest }): Promise<{ report: NewReport; digest: string }>;
```

`runNew` 規格：

1. 先 `listRecipes`；找不到 `recipe` → `SafeError('找不到此功能範本')`。
2. 只接受該 recipe 宣告的參數：未宣告的 key → `SafeError('不支援的參數：<key>')`；型別檢查：`string` 值為字串、≤ 200 字、不含控制字元且**不可以 `-` 開頭**（避免被當成旗標）；`enum` 必須在 `values` 內；`boolean` 必須是 boolean。
3. 組參數：以 `kebabFromCamel`（`[A-Z]` → `-` + 小寫）轉旗標；boolean `true` → `--key`，`false` → `--no-key`；string／enum → `--key`, `value`。引數順序：`['new', recipe, name, ...參數, '--json']`。
4. 預覽：執行（不加 `--yes`），輸出為 JSON 物件且結束碼 0 或 1 才算有效，否則 `SafeError('無法產生功能預覽')`。指紋 `digest = sha256(JSON.stringify({ create, modify, skipped, manual, conflicts }))`（取自報告）。
5. 沒有傳 `digest` → 回傳 `{ report, digest }`。
6. 傳了 `digest`：若與預覽指紋不同 → `SafeError('功能清單已變更，請重新預覽')`；報告有 `errors` 或 `conflicts` 時不寫入，直接回傳該報告；否則以同樣引數加 `--yes` 再執行，回傳寫入後報告（`applied`、`check`）。逾時 120 秒。
7. `name` 與 `recipe` 在 runner 再次用 `/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/` 驗證。

### `main.ts`

- 移除對 `blueprint-writer` 的舊 `runner/writeBlueprint` 分支，新增（放在同一區塊，沿用該處 try／catch 風格）：
  - `runner/createProject` → `createProject({ workspace, value: body.params })`
  - `runner/verifyBlueprint` → `verifyBlueprint({ value: body.params })`
  - `runner/projectCheck` → `checkProject`（參數 zod：`{ sessionId: z.uuid() }` strict）
  - `runner/projectRecipes` → `listRecipes`（同上）
  - `runner/projectNew` → `runNew`（zod：`sessionId`、`recipe`、`name`、`params: z.record(z.string().regex(/^[a-z][A-Za-z0-9]*$/), z.union([z.string().max(200), z.boolean()])).default({})`、`digest` 選填 64 位十六進位）
- 錯誤處理：`error instanceof SafeError` 直接回傳其訊息（HTTP 400）；其他錯誤回「無法完成專案操作，請稍後再試」。`ZodError` 同樣回 400 與通用訊息（不洩漏 schema 細節）。
- 以上方法都在 `await start()` 之前處理（不需要 Codex 程序）。

### `tests/runner-project.test.ts`（先寫測試）

同 Task 3 的 nest-recipes 範本建案後：

1. `checkProject`：乾淨專案報告 `ok === true`；新增違規檔案（檔名 PascalCase 的 `.controller.ts`）後報告含 `naming` finding；竄改 `.studio/conventions.json` 後報告含 `lock` finding。
2. `listRecipes`：回傳 `api-module`、`ui-component` 與其參數；專案內 recipe 被破壞時 `errors` 非空。
3. `runNew` 預覽：回傳 `create` 清單與指紋，且**沒有寫入**任何檔案。
4. `runNew` 套用：正確指紋 → 檔案建立、`app.module.ts` 插入生效、`applied === true`、`check` 結果 `ok`。
5. `runNew` 套用但指紋不符 → `功能清單已變更`，沒有寫入。
6. 參數驗證：未宣告的參數、`string` 值以 `-` 開頭（如 `--yes`）、`enum` 值不在清單、型別不符，全部拒絕；`name` 含大寫或 `/` 拒絕。
7. 套用到已存在同名檔案：報告 `conflicts` 非空、不寫入、不覆蓋。
8. 專案不存在／`project` 是符號連結：`SafeError('找不到有效的專案工作區')`。

- [ ] 實作並通過 `node --import tsx --test tests/runner-project.test.ts tests/runner-studio.test.ts`、`npm run check -w apps/runner`。
- [ ] commit「runner 新增專案驗收、功能清單與功能骨架」。

---

## Task 5：本機檔案服務開放必要的點開頭路徑，並把 astro-nestjs 改成新格式

**檔案**：`scripts/local-files/store.mjs`、`blueprints/astro-nestjs/**`；測試 `tests/local-files.test.ts`（追加）、`tests/runner-studio.test.ts`（追加）。

- [ ] **Step 1：host 可見性**。`blueprintRead` 目前拒絕不在 `visibleDotfiles` 的點開頭路徑，`.studio`、`.gitattributes` 會讀不到。把 `.studio`、`.gitattributes` 加入 `visibleDotfiles`（`store.mjs:8`）。在 `tests/local-files.test.ts` 補測試：`blueprintRead` 能讀 `.studio/conventions.json` 與 `.gitattributes`，仍拒絕 `.env`、`.git/config`、`.ssh/x`。
- [ ] **Step 2：結構**。`blueprints/astro-nestjs` 內：
  - 新增 `.gitattributes`，內容 `.studio/hooks/* text eol=lf`。
  - 刪除 `generators/`、`package-lock.json` 以外不動；`AGENTS.md` 改成只含**區塊外**的手寫補充（目前的開發規範文字大多會由 conventions 與 guidelines 產生，保留不能被規則表達的專案慣例即可，並刪除「藍圖驗收的重複 UI 檢查」這類舊說法，改指向 `node .studio/studio.mjs check`）。
  - 新增 `apps/api/src/app.module.ts`（結構同 `tests/fixtures/studio-kit/nest-recipes/apps/api/src/app.module.ts`：含 `studio:module-imports`、`studio:module-list` 兩個標記，匯入 `StatusModule`），`main.ts` 改為 `import { AppModule } from './app.module';` 並刪除內嵌的 AppModule。
- [ ] **Step 3：`.studio/conventions.json`**。以 `tests/fixtures/studio-kit/nest-recipes/.studio/conventions.json` 為格式範本，內容（路徑與規則由舊 `architecture.blueprint.json` 的 `rules` 轉換）：
  - `schemaVersion: 1`、`name: "astro-nestjs"`、`version` 等於新 manifest 版本（`2.0.0`）、`description`、`sync: {}`。
  - `layers`：`api-controllers`（`apps/api/src/**/*.controller.ts`）、`api-repositories`（`apps/api/src/**/*.repository.ts`）、`web`（`apps/web/src/**`）、`api`（`apps/api/**`）。`boundaries`：`api-controllers` 不可引用 `api-repositories`（message「Controller 只能透過 service 取得資料」）；`web` 不可引用 `api`（message「前端不可直接引用後端程式碼」）。實作時用測試確認重疊的 layer 判定符合預期（見 Step 6）。
  - `naming`：`apps/api/src/**/*.ts` kebab-case；`apps/web/src/components/**/*.tsx` PascalCase；`apps/web/src/components/**/*.ts` camelCase；`tests/**/*.mjs` kebab-case。
  - `headers`：`apps/**/*.{ts,tsx}` 與 `tests/**/*.mjs` 要求 `^/\*\* @file [^\r\n]+\*/`；同樣範圍要求結尾換行 `\n$`（message「檔案結尾須保留換行」）；`**/tsconfig.json` 要求 `"strict"\s*:\s*true`（message「tsconfig 須明確啟用 strict」）。
  - `content`：`apps/**/*.{ts,tsx}` 與 `tests/**/*.mjs` 禁止 `:\s*any\b`（「請使用明確型別或 unknown」）與 `[ \t]+$`（「移除行尾空白」）。
  - `required.directories`：`apps/api/src/modules`、`apps/web/src/components`、`apps/web/src/components/ui`、`apps/web/src/pages`、`tests`；`required.files`：`.editorconfig`、`.prettierrc`、`.gitignore`、`package.json`、`apps/api/package.json`、`apps/web/package.json`、`apps/api/tsconfig.json`、`apps/web/tsconfig.json`。
  - `fixed`：`.editorconfig`、`.prettierrc`。
  - `adapters["tsx-duplicate-ui"]`：`include: ["apps/web/src/**/*.tsx"]`、`minRepeats: 3`。
  - `guidelines` **不寫**（由 Studio 依能力注入）。
- [ ] **Step 4：recipes**。
  - `.studio/recipes/api-module/`：把 `generators/{controller,service,module}.ts.txt` 轉為 `*.ts.tpl`（`{{featureName}}` → `{{name.kebab}}`、`{{FeatureName}}` → `{{name.pascal}}`；樣板裡若有 `{{projectName}}` 改為 `{{project.name}}`，並在 conventions 的 `variables` 宣告 `name`——先檢查實際樣板有沒有使用，沒有就不必）。`recipe.json` 以 fixture 的 `api-module` 為藍本：`files` 三個目標路徑與舊 generator 相同，`inserts` 兩項註冊到 `app.module.ts` 的兩個標記，`next` 提示新增 migration／測試。不必保留 fixture 的 `withTests` 參數，除非同時新增 `tests/` 樣板。
  - `.studio/recipes/ui-component/`：參考 fixture 的 `ui-component`，目標 `apps/web/src/components/{{name.pascal}}.tsx`，樣板需符合 headers／content 規則（有 `@file` 註解、無 `any`、無行尾空白、結尾換行）。
- [ ] **Step 5：manifest**。`architecture.blueprint.json` 改為 `{ "version": "2.0.0", "files": [...], "modules": { "public-site": {...} } }`。`files` 包含：既有基礎檔案、`.gitattributes`、`apps/api/src/app.module.ts`、`.studio/conventions.json`、所有 recipe 檔案；**不含** `.studio/lock.json`、`.studio/studio.mjs`、`.studio/hooks/**`。
- [ ] **Step 6：測試**（追加到 `tests/runner-studio.test.ts`，使用 `buildTestStudio`、`readTree`）：
  - 讀 `blueprints/astro-nestjs`（照 manifest 的 `files` 與 `modules.public-site.files`）後 `verifyBlueprint` 成功，recipes 含 `api-module`、`ui-component`；`createProject` 成功且專案 `check` 為 ok。
  - 在建好的專案中分別放入違規檔案，確認 `checkProject` 有對應 finding：controller import repository（`boundaries`）、web 的 tsx import `apps/api`（`boundaries`）、`Wrong.controller.ts` 的 PascalCase 檔名（`naming`）、缺少 `@file`（`headers`）、`: any`（`content`）、三處相同 JSX 結構（`tsx-duplicate-ui`）、改動 `.prettierrc`（`fixed` 或 `lock`）。
  - `runNew` 對 `api-module customer-records`：建立三個檔案、`app.module.ts` 註冊成功，之後 `checkProject` 仍 ok；`ui-component stat-card` 同理。
  - **逐項比對舊 `blueprint-audit.ts` 的檢查**，把已轉換與**無法轉換**的項目（匯出宣告／介面欄位／`useState` 的 JSDoc、多參數具名物件）記錄在此任務的 commit 訊息中。
- [ ] `npm test` 的相關檔案、`npm run check` 通過後 commit「astro-nestjs 藍圖改為 studio-kit 格式」。

---

## Task 6：API 藍圖核心（格式、發布、建案展開、比較）

**檔案**：新增 `apps/api/src/project-fs.ts`；修改 `blueprint-validation.ts`、`blueprints.ts`、`project-blueprints.ts`、`db.ts`、`validation.ts`；改寫 `tests/blueprints.test.ts`（此任務完成草稿／發布／建案展開／比較的部分，API 與 runner 的串接用 mock）。

- [ ] **Step 1：`project-fs.ts`**。把 `blueprint-audit.ts` 的 `auditRoot`、`readAuditFile` 搬出並改名 `projectRoot`、`readProjectFile`（行為不變，檔頭與 JSDoc 更新）。
- [ ] **Step 2：`blueprint-validation.ts`**。
  - 保留 `safeBlueprintPath`、`blueprintByteLimit`、`blueprintManifest`、`publishBlueprintInput`、`blueprintProjectInput`、`blueprintVersionInput`。
  - 刪除 `blueprintLock`、`generators`、`rules`、`exceptions`、`namingStyle`、`ruleId`、`pattern`、`blueprintFeatureInput`（新的功能輸入放 `validation.ts`）。
  - `blueprintSchema` 改為 `{ version, files（1～120，必須包含 '.studio/conventions.json'，且不得包含保留路徑）, modules }`；`source` 的保留檢查改為：頂層檔名不可為 `architecture.blueprint.json`；另外 `reservedStudioPath(path)`：`.studio/lock.json`、`.studio/studio.mjs`、`.studio/hooks/` 開頭（小寫比對）一律拒絕（錯誤訊息「此檔案由系統產生，不可列入藍圖」）。modules 內的檔案套用同樣規則。
  - 匯出 `type BlueprintManifest`。
- [ ] **Step 3：`blueprints.ts`**。
  - `readBlueprintDraft`：保留流程，移除 generators／rules／directories／fixedFiles 相關檢查與 `generators` 來源檔；新增：讀到的 `.studio/conventions.json` 必須是 JSON 物件且 `version === manifest.version`（否則 `BadRequestException('conventions.json 的 version 必須等於藍圖版本')`）；`paths.length > 199` 的上限保留。
  - `describeBlueprint`：回傳 `{ version, digest, publishedAt, files, modules, ...published, defaults }`，移除 `generators`、`exceptions`。
  - 新增 `verifyRelease(release)`：呼叫 `rpc({ method: 'runner/verifyBlueprint', params: { files } })`，`files` 為基礎骨架＋所有 modules 的來源檔（依 manifest 路徑）；失敗時丟 `BadRequestException(message)`；成功回 `{ recipes }`。
  - `publishBlueprint`：digest 比對通過後先 `verifyRelease`，成功才寫入；失敗不寫入。
  - 新增 `previewBlueprint(id)`：`const release = await readBlueprintDraft(id)` → `verifyRelease` → 回傳 `{ ...describeBlueprint(release), recipes: recipes.map(({ id, name, description }) => ({ id, name, description })) }`；controller 的 `blueprintDraft` 改呼叫它。
  - `listBlueprints`：略過舊格式發布檔（`manifest.files` 不含 `.studio/conventions.json` 的視為不相容，不列出、不丟錯）。
  - `renderBlueprint({ release, name, capabilities, templateId, catalogVersion, templateVersion })`：
    1. 依 `capabilities` 決定 modules，`paths = [...manifest.files, ...modules 的檔案]`；
    2. 取各檔案文字，`replaceAll('{{projectName}}', name)`；
    3. `.studio/conventions.json` 以新函式 `injectGuidelines({ text, guidelines })` 處理：`JSON.parse` → `value.guidelines = guidelines` → `JSON.stringify(value, null, 2) + '\n'`；`guidelines = release.published.items.filter(item => capabilities.includes(item.id)).map(({ id, name, rules, verification }) => ({ id, name, rules, verification }))`；
    4. 回傳 `{ files, modules: [{ id, version }], digest: contentDigest(files) }`；**不再產生 `architecture.lock.json`**；`enforceSize` 保留。
  - 刪除 `renderBlueprintFeature`。`checkBlueprintPaths` 保留（發布路徑檢查仍需要）。
  - 匯出的 `injectGuidelines` 需有單元測試。
- [ ] **Step 4：`db.ts`**。`SessionSelection.blueprint` 移除 `rules`，只留 `name`、`version`、`digest`（更新 JSDoc）。
- [ ] **Step 5：`project-blueprints.ts`**。
  - `planProject`、`projectPlanView`：`rendered.lock.modules` → `rendered.modules`。
  - `sessionBlueprint`：不變。
  - 刪除 `projectAudit` 與 `blueprint-audit` 的 import。
  - `compareProjectBlueprint`：使用 `projectRoot`／`readProjectFile`；`rulesChanged` 改為「base 與 target 的 `.studio/conventions.json` 內容不同，或有任何 `.studio/recipes/` 底下的檔案新增／修改／移除」；其餘邏輯（added／changed／removed、`locallyChanged`、能力差異）不變；`modules` 用 `rendered.modules`。
  - `managedProjectInstructions(selection)` 改為（逐句輸出，不再展開規則）：

```ts
return [
  `本聊天使用架構藍圖 ${snapshot.version} 建立「${snapshot.name}」。`,
  '骨架已由系統建立於 project/，開始前先讀 project/AGENTS.md，其中的專案規範與開發準則必須遵守。',
  '修改後在 project/ 執行 node .studio/studio.mjs check，結束碼為 0 才算完成；新增功能先執行 node .studio/studio.mjs new --list，有合適的範本就用範本產生。',
  '不要修改 .studio/ 內的檔案；規範需要調整時告知負責人。',
  '驗證後逐項說明已執行、失敗及尚未執行的檢查。',
].join('\n');
```

- [ ] **Step 6：`validation.ts`**。新增 `blueprintFeatureInput = z.object({ recipe: slug, name: slug, params: z.record(z.string().regex(/^[a-z][A-Za-z0-9]*$/), z.union([z.string().max(200), z.boolean()])).default({}), digest: 64 位十六進位選填 }).strict()`（`slug` 沿用 blueprint-validation 的格式，必要時匯出）；`createSessionInput` 不變。
- [ ] **Step 7：測試（改寫 `tests/blueprints.test.ts`，先刪掉所有舊測試與對 `blueprint-audit`、`writeBlueprint`、`renderBlueprintFeature`、`projectAudit` 的引用）**。使用 `context.mock.method(globalThis, 'fetch', …)` 同時模擬本機檔案服務（沿用原測試作法）與 runner `/rpc`（轉給 `verifyBlueprint`／`createProject` 的真實實作，需 `buildTestStudio`）：
  1. manifest 驗證：缺少 `.studio/conventions.json`、列了 `.studio/lock.json`／`.studio/hooks/pre-commit`／`.studio/studio.mjs`、conventions `version` 與 manifest 不符、舊格式（含 `generators`／`rules`）都被拒絕。
  2. `injectGuidelines`：寫入 guidelines、保留其他欄位、輸出以換行結尾；輸入不是 JSON 物件時丟錯。
  3. 預覽＋發布：用 `blueprints/astro-nestjs` 複製到暫存資料夾；預覽回傳 recipes；故意弄壞 conventions（非法 regex）→ 預覽與發布都以「藍圖建置失敗」拒絕且不寫發布檔；digest 不符、重複發布沿用原本的錯誤訊息。
  4. 建案展開：`planProject` 兩次結果相同（指紋穩定）；展開後的 conventions 含所選能力的 guidelines（用目錄內全部能力測一次，確認每個能力都能通過 studio 的 guidelines schema，經 runner `createProject` 建案成功）；`public-site` module 檔案依勾選加入；`architecture.lock.json` 不再出現。
  5. 版本比較：與原測試同構（新版 README 變更、工作區已改 → `locallyChanged`、module 移除 → `removed`、`rulesChanged` 在 conventions 變動時為 true、工作區檔案不被修改）。
  6. 舊格式已發布版本（在 `DATA_DIR/blueprints/<id>/1.1.0.json` 放舊格式內容）不會讓 `listBlueprints` 失敗，且不被列出。
  7. `managedProjectInstructions` 輸出含 `node .studio/studio.mjs check` 與 `new --list`，不含舊的規則清單格式（`■`）。
- [ ] 本任務完成時 `npm run check -w apps/api` 會因 `workspace.service.ts`／`controller.ts` 仍引用已刪除的函式而失敗，這是預期的（Task 7 修正）；本任務的驗收標準是 `tests/blueprints.test.ts` 通過，且 `project-blueprints.ts`、`blueprints.ts`、`blueprint-validation.ts`、`project-fs.ts`、`db.ts` 本身沒有型別錯誤（用 `npx tsc --noEmit -p apps/api/tsconfig.json` 檢查，錯誤只能出現在 `workspace.service.ts` 與 `controller.ts`）。**不要**為了讓 tsc 通過而註解或暫時保留舊函式。commit 訊息註明「與下一個 commit 需一起通過 check」。
- [ ] commit「API 藍圖改為 studio-kit 格式：驗證、發布試建、展開與比較」。

---

## Task 7：API 服務與路由串接 runner

**檔案**：`apps/api/src/workspace.service.ts`、`controller.ts`；測試追加到 `tests/blueprints.test.ts`（或新檔 `tests/project-service.test.ts`，若 `WorkspaceService` 難以單獨建立則直接測函式並說明）。

- [ ] **Step 1：建案**（`createSession`）：`runner/writeBlueprint` 改為 `rpc({ method: 'runner/createProject', params: { sessionId: session.id, files: plan.rendered.files } })`；`blueprint` 快照不再放 `rules`：`blueprint: { name, version, digest: plan.release.digest }`；失敗時維持刪除 session 並丟 `BadRequestException`（訊息取 runner 回傳的安全訊息）。
- [ ] **Step 2：功能清單**：`projectGenerators` 改為 `projectRecipes(id)`：`session` 存在且有 `selection.blueprint` → `rpc('runner/projectRecipes')`，回傳 `{ recipes, errors }`。
- [ ] **Step 3：功能骨架**（`projectFeature`）：解析 `blueprintFeatureInput`；沒有 `digest` → `rpc('runner/projectNew', { sessionId, recipe, name, params })` 直接回傳；有 `digest` → 保留既有互斥邏輯（`ticking`、`projectOperations`、無進行中任務檢查）後呼叫 runner，成功後 `this.emit({ type: 'refresh', sessionId: id })`；runner 回「功能清單已變更」類訊息時轉成 `ConflictException`，其他轉 `BadRequestException`。**移除對 `renderBlueprintFeature`、`sessionBlueprint` 的依賴**（專案必須有 `selection.blueprint` 才能使用）。
- [ ] **Step 4：驗收**（`auditProject`）：`rpc('runner/projectCheck')`，回傳報告；錯誤訊息沿用「無法完成架構驗收…」。
- [ ] **Step 5：controller**：路徑 `sessions/:id/blueprint/generators` → `…/recipes`；`blueprintDraft` 呼叫 `previewBlueprint`；其餘路由維持。
- [ ] **Step 6：測試**（對 `WorkspaceService` 能獨立建立則整合測；否則測 service 方法依賴的純函式）。至少涵蓋：建案 RPC 參數與快照內容（沒有 `rules`）；功能預覽不加鎖、套用時在有進行中任務時被拒；指紋不符轉 409；驗收透傳 runner 報告。
- [ ] **Step 7**：`npm run check`（此時 api、runner、studio-kit 全部要過；web 尚未改，若 web 型別因 api.ts 未改而失敗，繼續 Task 8 再要求 web 通過）、`node --import tsx --test tests/blueprints.test.ts` 通過。
- [ ] commit「API 以 runner 執行專案建案、驗收與功能骨架」。

---

## Task 8：前端

**檔案**：`apps/web/src/components/api.ts`、`ProjectBlueprint.tsx`、`BlueprintPublishing.tsx`；測試：若既有前端測試機制不存在則以 `npm run check -w apps/web`、`npm run build -w apps/web` 為準，並在瀏覽器手動驗證（見 Task 10）。

- [ ] **Step 1：`api.ts`**。
  - `BlueprintVersion`：移除 `generators`、`exceptions`；加入選填 `recipes?: Array<{ id: string; name: string; description: string }>`。
  - 新增 `CheckReport`（對應 `packages/studio-kit/src/report.ts` 的 `CheckReport`，只列畫面用到的欄位：`ok`、`configErrors: Array<{ path; message }>`、`findings: Array<{ rule; path; line?; message; exception? }>`、`skipped: Array<{ path; reason }>`、`staleExceptions`、`notes: string[]`、`summary`）、`RecipeEntry`（`id`、`name`、`description`、`params: Record<string, { type: 'string'|'enum'|'boolean'; description: string; default?: string|boolean; values?: string[]; pattern?: string }>`）、`NewReport`（`create: string[]`、`modify: Array<{ path; marker; text }>`、`skipped`、`manual`、`conflicts: string[]`、`applied: boolean`、`check: CheckReport | null`、`next: string[]`、`errors: Array<{ path; message }>`）。每個欄位寫繁中 JSDoc。`BlueprintPlan` 維持給建案預覽用。
- [ ] **Step 2：`ProjectBlueprint.tsx`**。
  - 驗收：`useState<CheckReport | null>`；以 `ruleLabels` 對照（`lock` 規範鎖定、`sync` AI 規則同步、`required` 必要項目、`naming` 命名、`headers` 檔頭、`content` 禁止寫法、`boundaries` 依賴邊界、`fixed` 固定檔、`tsx-duplicate-ui` 重複 UI）；顯示：總結（`ok`）、`configErrors`、各規則問題數（由 `findings` 統計，已核准例外不計失敗）、`findings` 列表（最多顯示 300 筆，與工具回報上限一致）、`skipped`、`notes`；永遠顯示「須人工確認」固定清單：註解是否清楚解釋用途、限制與原因；匯出宣告／介面欄位的 JSDoc 與多參數具名物件（studio 不自動檢查）；專案型別檢查、建置與測試；部署啟動與業務情境驗收。
  - 功能：`useSWR<{ recipes: RecipeEntry[]; errors: Array<{ path: string; message: string }> }>(base + '/recipes')`；選擇範本後依 `params` 動態產生欄位（`string` → text input，若有 `pattern` 以 `pattern` 屬性提示；`enum` → select；`boolean` → checkbox），預設值取 `default`（字串預設值內含 `{{name.kebab}}` 這類佔位符時，欄位留空並顯示預設說明，不送出該參數，讓 studio 套用預設）；切換範本或修改任何欄位都清掉預覽；預覽 → 顯示 `create`／`modify`／`manual`／`conflicts`／`errors`；有 `conflicts` 或 `errors` 時停用確認；確認時帶 `digest`，完成後顯示寫入後 `check` 結果並呼叫 `onFilesChanged`。
  - 比較：邏輯不變，`rulesChanged` 文案改為「目標版本調整了專案規範或功能範本」。
  - 所有 state 保留繁中 JSDoc；元件 props 維持。
- [ ] **Step 3：`BlueprintPublishing.tsx`**：預覽顯示基礎檔案、modules、**功能範本清單**（`draft.recipes`）；移除 generators／exceptions 區塊；說明文字加註「發布前會在暫存環境試建並執行檢查，失敗時不能發布」；錯誤顯示維持。
- [ ] **Step 4**：`npm run check`、`npm run build` 全過，commit「前端改用 studio-kit 的驗收與功能範本」。

---

## Task 9：刪除舊程式、Docker 與文件

**檔案**：刪除 `apps/api/src/blueprint-audit.ts`、`ui-duplication.ts`、`tests/ui-duplication.test.ts`；修改 `Dockerfile`、`.env.example`、`README.md`、必要時 `scripts/`。

- [ ] **Step 1：刪除並清理**。刪除上述檔案；`grep -rn "blueprint-audit\|ui-duplication\|renderBlueprintFeature\|architecture.lock\|generators\|writeBlueprint" apps scripts tests blueprints README.md` 不應再有實質引用（`docs/superpowers` 內的歷史文件不動）。若 `typescript` 依賴因此在 `apps/api` 不再使用，檢查 `apps/api/package.json`：確認沒有其他引用後移除該依賴並更新 lockfile（`npm install --package-lock-only`）；不確定就保留。
- [ ] **Step 2：Dockerfile**。
  - `dependencies` 階段加 `COPY packages/studio-kit/package.json packages/studio-kit/package.json`。
  - `build` 階段在 `COPY apps apps` 之後加 `COPY packages packages`（`npm run build` 會連同 studio-kit 一起建置）。
  - `runner` 階段加 `COPY --from=build /app/packages/studio-kit/dist/studio.mjs /app/studio/studio.mjs`，並在 `ENV` 加入 `STUDIO_BIN=/app/studio/studio.mjs STUDIO_TRUSTED_TYPESCRIPT_DIR=/app`。
  - 確認 `/app/node_modules/typescript` 存在（根 `devDependencies`，`npm ci` 會安裝）。
- [ ] **Step 3：開發環境**。`.env.example` 加上註解與設定：`STUDIO_BIN=../../packages/studio-kit/dist/studio.mjs`（開發時需先 `npm run build -w packages/studio-kit`；Docker 由映像內建）。若 `scripts/configure.mjs` 會複製或產生 `.env`，確認新增的變數不會被誤覆寫；`npm run dev:runner` 的啟動文件在 README 說明先建置 studio-kit。
- [ ] **Step 4：README**。更新藍圖章節：新格式（manifest 三欄、`.studio/` 結構）、發布前試建、建案流程、驗收與功能骨架如何由 `.studio/studio.mjs` 提供、`STUDIO_BIN` 與 `STUDIO_TRUSTED_TYPESCRIPT_DIR` 的用途與安全原因、不保留舊格式的說明、舊檢查範圍縮減（見 Task 5）。
- [ ] **Step 5**：`npm run check && npm run build && npm test` 全過。若本機有 Docker，執行 `docker build --target runner -t studio-runner-test .`，並在容器內 `docker run --rm --entrypoint node studio-runner-test /app/studio/studio.mjs --version` 驗證；沒有 Docker 就在報告中明講「未驗證映像建置」。
- [ ] **Step 6**：commit「移除舊的藍圖稽核程式，Docker 內建 studio.mjs」。

---

## Task 10：端到端驗證

不寫新功能，只驗證與修正：

- [ ] **Step 1**：`npm run check`、`npm run build`、`npm test`（全部）。記錄測試數量與結果。
- [ ] **Step 2：腳本化煙霧測試**（在 scratchpad 目錄，不放進專案）：用實際建置的 `studio.mjs` 與 `blueprints/astro-nestjs`，依序跑 `verifyBlueprint` → `createProject` → `checkProject` → `runNew api-module` → `checkProject`，把輸出貼在報告裡；再手動模擬一次：在 `project/` 內 `git add -A && git commit`（pre-commit hook 通過），並製造違規後 commit 被擋。
- [ ] **Step 3：UI 驗證**（若環境允許啟動 API／web／runner，否則明講未驗證）：發布藍圖預覽（含試建失敗訊息）、建立專案、架構驗收、新增功能（預覽→確認）、版本比較。
- [ ] **Step 4**：整理已知限制（檢查範圍縮減、Docker 是否驗證、匯出對 `.git`／`core.hooksPath` 的影響）寫進最終報告。

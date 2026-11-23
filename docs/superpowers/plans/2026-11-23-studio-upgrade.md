# 子專案 5：`studio upgrade` 與 Studio 升級整合實作計畫

> 設計文件：`docs/superpowers/specs/2026-11-23-studio-upgrade-design.md`（含「與原設計的差異」）。本計畫依賴它的決定，實作時若發現與設計衝突，先停下回報，不自行改設計。

**分支**：`feat/studio-upgrade`（疊在 `feat/studio-integration` 之上）。**語言**：註解、錯誤訊息、commit 訊息用繁體中文；識別字用英文。**程式規範**：遵守根目錄 `AGENTS.md`（檔頭 `@file`、每個 state／prop／interface 欄位／匯出函式的繁中 JSDoc、多參數具名物件、`strict`、不用 `any`、外部輸入用 zod）。**驗證指令**（一律在 Node 24 執行）：

```bash
export PATH=$HOME/.nvm/versions/node/v24.15.0/bin:$PATH
npm run check
npm run build
npm test
```

單一測試檔：`node --import tsx --test tests/<檔名>.test.ts`。每個任務結束都要通過 `npm run check`、`npm run build` 與 `npm test`（全部），並各自 commit，訊息結尾空一行加 `Co-Authored-By` 行（依 session 指示）。**不要使用 `git stash`。** 每個任務都能單獨保持綠燈，沒有刻意無法通過的任務。

## 共用背景（每個任務都適用）

**既有能力**

- studio-kit 子指令：`check [--json] [--no-commands] [--changed|--staged]`、`lock`、`sync [--yes] [--json]`、`new --list --json`、`new <範本> <名稱> [--參數 值] --json [--yes]`、`hook claude-post-edit|claude-stop`；`--root <path>` 位置不限；結束碼 0／1／2；`--json` 在 0／1／2 都輸出 JSON。
- 寫入只透過 `packages/studio-kit/src/apply.ts` 的 `applyPlan`（`wx` 新增、修改前比對 `before`、上層不可為符號連結、失敗全部還原）。sync 的純邏輯在 `sync.ts` 的 `planSync`，流程在 `sync-command.ts`。lock 相關在 `lock.ts`（`hashText`、`createLock`、`checkLock`、`conventionsPath`、`lockPath`、`recipesDirectory`），核准檢查是 `project-io.ts` 的 `approvalErrors`。
- runner 一律以 `apps/runner/src/studio-runner.ts` 的 `runStudio({ root, args, timeoutMs })` 執行**映像內**的 studio.mjs（`STUDIO_BIN`），環境由 `studioEnv` 限縮；`--changed`／`--staged` 被禁止（會呼叫 git diff，可能執行專案 `.git/config` 的 filter 驅動）。可回報給使用者的錯誤只用 `SafeError`；`main.ts` 把 `SafeError` 與 `ZodError` 轉 400，其餘 500 通用訊息。
- API 呼叫 runner 一律用 `apps/api/src/runner.ts` 的 `rpc({ method, params })`；`methodTimeoutMs` 內的長時間方法走 `transport.postLong`（node:http，無 HTTP 逾時，時限只由 `AbortSignal.timeout` 決定）。
- 功能骨架的預覽／套用樣板：runner `project-studio.ts` 的 `runNew`、API `workspace.service.ts` 的 `projectFeature`、前端 `ProjectBlueprint.tsx`。

**子專案 4 的教訓（務必遵守）**

1. **Node 版本**：測試在 Node 24 執行（`PATH=$HOME/.nvm/versions/node/v24.15.0/bin:$PATH`；預設 shell 的 node 是 v20）。使用者的開發伺服器以 **Node 20** 執行 API，所以 `apps/api`、`apps/runner` 新增的程式碼必須能在 Node 20 載入：不可使用 `Promise.withResolvers`、`Array.fromAsync`、`Set.prototype.union/intersection/difference`、`Object.groupBy`、`RegExp.escape`、`fs.glob`、`process.getBuiltinModule` 等 Node 21+ API。studio-kit 本身打包為 `node24`，不受此限。
2. **絕對不要 import `undici`**（在 Node 20.19 會讓開發中的 API 崩潰）；長時間方法只要加進 `methodTimeoutMs` 就會走 node:http 傳輸。
3. **node:test 的根層級 `before` 會同時執行**（Node 20 與 24 皆然）：依賴 `config` 的伺服器或狀態必須在**同一個** hook 內、於載入 config 之後建立（見 `tests/runner-rpc.test.ts`）。
4. **測試標記腳本**：`.mjs` 是 ESM，裡面寫 `require(...)` 會直接丟錯，讓「標記檔不存在」的斷言失去鑑別力。會被 git 或 shell 執行的標記腳本用 `#!/bin/sh` + `touch <標記>`（並 `chmod 755`），被 Node `require` 的假模組用 `.js`／`.cjs`；同時斷言結束碼或報告內容，證明流程真的跑過那段。
5. `runSafe` 只傳最小環境（`studioEnv`）；不要為了方便把 `process.env` 傳給子程序。
6. macOS 的 `os.tmpdir()` 是連結（`/var` → `/private/var`）；runner 比對暫存路徑時一律先 `realpath`。
7. 預覽過期的判斷在本子專案改為錯誤代碼（Task 7），不要再新增任何字串比對。
8. 測試工具：`tests/blueprint-test-utils.ts` 的 `buildTestStudio()`（只建一次並設定 `STUDIO_BIN`）、`readTree({ dir, exclude })`、`tempWorkspace()`；studio-kit 的 git 子程序環境用 `tests/studio-kit-test-env.ts` 的 `isolatedEnv()`；`packages/studio-kit/build.mjs` 不可有頂層 await（測試以 tsx 的 CJS 載入器 require）。
9. 錯誤訊息只含專案相對路徑，不得含絕對路徑、憑證或 SQL。
10. 整合測試需要 MariaDB 測試資料庫：先 `npm run build`，再 `npm run test:prepare`、`npm run test:integration`（子專案 4 已成功執行過）。

## 檔案結構總覽

| 動作 | 路徑 |
|---|---|
| 修改 | `packages/studio-kit/src/files.ts`、`project-io.ts`、`sync.ts`、`hook-command.ts`、`apply.ts`、`sync-command.ts`、`sync-report.ts`、`cli.ts`、`cli-types.ts`、`bin.ts` |
| 新增 | `packages/studio-kit/src/upgrade-source.ts`、`upgrade.ts`、`upgrade-report.ts`、`upgrade-command.ts` |
| 修改 | `apps/runner/src/studio-runner.ts`、`project-builder.ts`（匯出）、`project-studio.ts`、`main.ts` |
| 新增 | `apps/runner/src/project-upgrade.ts` |
| 修改 | `apps/api/src/runner.ts`、`workspace.service.ts`、`project-blueprints.ts`、`controller.ts`、`validation.ts` |
| 修改 | `apps/web/src/components/api.ts`、`ProjectBlueprint.tsx` |
| 新增 | `apps/web/src/components/upgradeView.ts` |
| 修改 | `README.md`、`tests/integration.mjs` |
| 新增測試 | `tests/studio-kit-upgrade.test.ts`、`tests/studio-kit-upgrade-cli.test.ts`、`tests/runner-upgrade.test.ts`、`tests/upgrade-view.test.ts` |
| 擴充測試 | `tests/studio-kit-host.test.ts`、`studio-kit-sync.test.ts`、`studio-kit-sync-cli.test.ts`、`studio-kit-hook-cli.test.ts`、`studio-kit-apply.test.ts`、`runner-project.test.ts`、`runner-rpc.test.ts`、`project-service.test.ts` |

---

## Task 1：studio-kit 不讀取上層資料夾是符號連結的路徑

**檔案**：`packages/studio-kit/src/files.ts`、`project-io.ts`；測試 `tests/studio-kit-host.test.ts`（追加）。

- [ ] **Step 1：測試（先寫、先看失敗）**。在暫存 git repo（`isolatedEnv()`）：
  - 建 `outside/secret.txt`（在專案根目錄**外**，內容 `TOP-SECRET`）；專案內建 `p/secret.txt`，`git add p/secret.txt`；之後 `rm -r p` 並 `symlink(outside, p)`。
  - `listFiles({ root })`：`files` 不含 `p/secret.txt`；`skipped` 含 `{ path: 'p/secret.txt', reason: '上層資料夾是符號連結' }`。
  - `createReader({ root })('p/secret.txt')` 回傳 `{ skip: '上層資料夾是符號連結' }`；`createReader({ root })('a/../x')` 回傳 `{ skip: '無法讀取' }`。
  - `readRegularFile({ root, path: 'p/secret.txt' })` 為 `null`。
  - 已從索引刪除實體的情況（`git add q/a.txt` 後 `rm -r q`）：`listFiles` 不列入 `files` 也不列入 `skipped`（維持原本忽略）。
  - 打包 CLI 測試（同檔或 `tests/studio-kit-cli.test.ts`）：規範有 `content: [{ include: '**/*.txt', forbid: 'TOP-SECRET', message: '不可含祕密' }]`，`check --json` 的 `findings` 沒有 `p/secret.txt`，`skipped` 有它與原因；也就是沒有讀到專案外的內容。
  - 一般情況不受影響：專案內一般巢狀資料夾的檔案照常列出與讀取（既有測試全過）。
- [ ] **Step 2：實作 `files.ts`**。在 `listFiles` 之前新增：

```ts
/** 上層資料夾經過符號連結時的略過原因。 */
export const linkedParentReason = '上層資料夾是符號連結';

/** 專案相對路徑的上層資料夾狀態：ok 為每一層都是專案內真實資料夾；missing 為某層不存在或不是資料夾；linked 為某層是符號連結。 */
export type ParentState = 'ok' | 'missing' | 'linked';

/**
 * 建立判斷上層資料夾狀態的函式，依資料夾快取。
 * 原因：git 索引可被竄改成列出 p/secret.txt，而 p 是指向專案外的連結；lstat 只看最後一段，readFileSync 會跟隨中間的連結讀到專案外。
 * 逐層 lstat 比「realpath 在專案內」更嚴格（專案內互相連結的資料夾也算 linked），git 本來就不追蹤連結資料夾底下的檔案，正常專案不受影響。
 * @param input 專案根目錄。
 * @returns 判斷函式；路徑含空段、. 或 .. 時回傳 missing。
 */
export function parentState({ root }: { root: string }): (path: string) => ParentState {
  const cache = new Map<string, ParentState>();
  const check = (directory: string): ParentState => {
    if (directory === '') return 'ok';
    const cached = cache.get(directory);
    if (cached !== undefined) return cached;
    const slash = directory.lastIndexOf('/');
    let state = check(slash < 0 ? '' : directory.slice(0, slash));
    if (state === 'ok') {
      try {
        const info = lstatSync(join(root, directory));
        state = info.isSymbolicLink() ? 'linked' : info.isDirectory() ? 'ok' : 'missing';
      } catch {
        state = 'missing';
      }
    }
    cache.set(directory, state);
    return state;
  };
  return path => {
    const parts = path.split('/');
    if (parts.some(part => part === '' || part === '.' || part === '..')) return 'missing';
    return check(parts.slice(0, -1).join('/'));
  };
}
```

  `listFiles` 的迴圈改為先檢查上層：

```ts
  const parents = parentState({ root });
  for (const path of candidates.sort()) {
    const parent = parents(path);
    if (parent === 'linked') {
      skipped.push({ path, reason: linkedParentReason });
      continue;
    }
    if (parent === 'missing') continue;
    let info;
    // 以下維持原本的 lstat、符號連結、大小判斷
```

  `createReader`：

```ts
export function createReader({ root }: { root: string }): (path: string) => ReadResult {
  const parents = parentState({ root });
  return path => {
    const parent = parents(path);
    if (parent !== 'ok') return { skip: parent === 'linked' ? linkedParentReason : '無法讀取' };
    // 以下維持原本的 readFileSync 與 NUL 判斷
  };
}
```

  更新 `createReader`、`listFiles` 的 JSDoc 說明新行為；檔頭不變（仍只讀取）。
- [ ] **Step 3：`project-io.ts` 的 `readRegularFile`** 先檢查 `parentState({ root })(path) === 'ok'`，否則回傳 `null`；JSDoc 補「上層資料夾是符號連結時也回傳 null」。
- [ ] **Step 4**：驗證指令全過。
- [ ] **Step 5**：commit「studio-kit 不讀取上層資料夾是符號連結的路徑，避免被竄改的 git 索引讀到專案外檔案」。

---

## Task 2：studio-kit 把符號連結的 `.git/hooks` 視為既有 hook

**檔案**：`packages/studio-kit/src/files.ts`（`existingGitHooks`、`readHooksPath`）、`sync.ts`（`HooksPathState`、`planSync` 的說明）；測試 `tests/studio-kit-sync.test.ts`、`tests/studio-kit-sync-cli.test.ts`（追加）。

- [ ] **Step 1：測試**：
  - `studio-kit-sync.test.ts`：`planSync({ …, hooksPath: { kind: 'existing-hooks', hooks: [], linked: true } })` 的 hooksPath 為 `manual`，`reason` 以「.git/hooks 是符號連結；設定 core.hooksPath 會停用它們。」開頭；`{ hooks: ['pre-commit'], linked: true }` 的 reason 含「.git/hooks 是符號連結（含 pre-commit）」；不帶 `linked` 時 reason 與既有測試（`.git/hooks 已有 pre-push、post-checkout；…`）逐字相同。
  - `studio-kit-sync-cli.test.ts`（git repo）：
    1. `.git/hooks` 換成指向另一個含 `pre-commit` 的資料夾的符號連結 → `sync --json` 的 hooksPath 為 `manual` 且 reason 含「符號連結」；`sync --yes` 後 `git config --get core.hooksPath` 沒有值。
    2. 同上但連結目標是空資料夾 → 仍為 `manual`。
    3. `.git/hooks/pre-commit` 本身是符號連結（指向 repo 外的腳本）→ `manual`，reason 含 `pre-commit`。
- [ ] **Step 2：實作**。`sync.ts`：

```ts
export type HooksPathState = { kind: 'no-git' } | { kind: 'not-top-level' } | { kind: 'unset' }
  | { kind: 'existing-hooks'; hooks: string[]; /** .git/hooks 本身是符號連結（例如共用 hook 資料夾）；設定 hooksPath 同樣會讓它失效。 */ linked?: boolean }
  | { kind: 'value'; value: string };
```

  `planSync` 的 existing-hooks 分支：

```ts
const where = hooksPath.linked
  ? `.git/hooks 是符號連結${hooksPath.hooks.length ? `（含 ${hooksPath.hooks.join('、')}）` : ''}`
  : `.git/hooks 已有 ${hooksPath.hooks.join('、')}`;
plan.targets.push({ target: 'hooksPath', path: hooksPathLabel, status: 'manual', reason: `${where}；設定 core.hooksPath 會停用它們。請把這些 hook 複製到 .studio/hooks 後手動執行 git config core.hooksPath .studio/hooks，或在既有 pre-commit 加入 node .studio/studio.mjs check --staged` });
```

  `files.ts`：

```ts
/** 列出 git 預設 hook 資料夾中實際使用的 hook（一般檔案與符號連結，排除 .sample），並回報資料夾本身是否為符號連結。 @param input 專案根目錄。 @returns hook 名稱與是否為連結；資料夾不存在時為空且非連結。 */
function existingGitHooks({ root }: { root: string }): { hooks: string[]; linked: boolean } {
  const output = git({ root, args: ['rev-parse', '--git-path', 'hooks'] });
  if (!output) return { hooks: [], linked: false };
  const directory = resolve(root, output.toString('utf8').trim());
  let linked: boolean;
  try {
    linked = lstatSync(directory).isSymbolicLink();
  } catch {
    return { hooks: [], linked: false };
  }
  try {
    const hooks = readdirSync(directory, { withFileTypes: true })
      .filter(entry => (entry.isFile() || entry.isSymbolicLink()) && !entry.name.endsWith('.sample'))
      .map(entry => entry.name)
      .sort();
    return { hooks, linked };
  } catch {
    return { hooks: [], linked };
  }
}
```

  `readHooksPath`：`const { hooks, linked } = existingGitHooks({ root }); return hooks.length || linked ? { kind: 'existing-hooks', hooks, ...(linked ? { linked } : {}) } : { kind: 'unset' };`。
- [ ] **Step 3**：驗證指令全過。
- [ ] **Step 4**：commit「sync 把符號連結的 .git/hooks 與 hook 檔視為既有 hook，改為手動處理」。

---

## Task 3：Stop hook 不因 AI 無法修正的 lock／sync 問題阻擋

**檔案**：`packages/studio-kit/src/hook-command.ts`；測試 `tests/studio-kit-hook-cli.test.ts`（追加）。

- [ ] **Step 1：測試**（打包 CLI、stdin JSON `{ cwd: root }`）：
  1. 只有 `lock` 問題（lock 後竄改 `conventions.json` 的 `description`）→ 結束碼 1；stderr 含「規範鎖定」、「需由負責人處理」與「未阻擋本次結束」。
  2. 只有 `sync` 問題（規範有 `"sync": {}`、lock 後不執行 sync）→ 結束碼 1，stderr 含「AI 規則同步」。
  3. `lock` 問題加上命名違規檔案 → 結束碼 2；stderr 含違規路徑，且最後一行含「其中「規範鎖定」與「AI 規則同步」的問題需由負責人處理」。
  4. 規範設定錯誤（`conventions.json` 不是 JSON）→ 仍為結束碼 2。
  5. 既有測試（重試放行、無效輸入回 1、沒有變動不跑指令等）全部維持；若有既有測試依賴「只有 lock 問題時回 2」，改成新行為並在 commit 訊息說明。
- [ ] **Step 2：實作**。在檔案頂端新增：

```ts
/** AI 無法自行修正的規則：lock 只能由負責人重新鎖定；sync 需執行 studio sync，會寫入 AI 被要求不可修改的 .studio/hooks。 */
const ownerOnlyRules: ReadonlySet<RuleId> = new Set<RuleId>(['lock', 'sync']);
```

  `stop` 在 `buildReport` 之後改為：

```ts
  if (exitCodeOf(report) === 0) return 0;
  const unresolved = report.findings.filter(finding => !finding.exception);
  const ownerOnly = unresolved.filter(finding => ownerOnlyRules.has(finding.rule));
  const failedCommands = report.commands.filter(command => command.status !== 'passed').length;
  if (!report.configErrors.length && unresolved.length === ownerOnly.length && failedCommands === 0) {
    const lines = ownerOnly.slice(0, maxFeedback).map(finding => `  ${ruleLabels[finding.rule]}  ${finding.path}  ${finding.message}`);
    io.stderr(`studio：有 ${ownerOnly.length} 項規範鎖定或 AI 規則同步問題需由負責人處理（AI 無法修正，未阻擋本次結束）：\n${lines.join('\n')}\n`);
    return 1;
  }
  const note = ownerOnly.length ? '其中「規範鎖定」與「AI 規則同步」的問題需由負責人處理，AI 不必修正，請告知使用者。\n' : '';
  io.stderr(`studio 檢查未通過，請修正後再結束：\n${formatText({ report, color: false })}${note}`);
  return 2;
```

  （`RuleId` 從 `./validation` 匯入型別。）更新 `stop` 的 JSDoc 與檔頭：「以結束碼 2 把 AI 可修正的問題回饋給 AI；只剩 lock／sync 問題時以結束碼 1 顯示給使用者、不阻擋」。`claude-post-edit` 不改。
- [ ] **Step 3**：驗證指令全過。
- [ ] **Step 4**：commit「Stop hook 只剩規範鎖定或 AI 規則同步問題時不阻擋，改以結束碼 1 告知使用者」。

---

## Task 4：`applyPlan` 支援刪除，sync 寫入後步驟抽成共用函式

**檔案**：`packages/studio-kit/src/apply.ts`、`sync-command.ts`；測試 `tests/studio-kit-apply.test.ts`（追加）。行為重構，不改 sync 對外輸出。

- [ ] **Step 1：測試**：
  1. 刪除：`remove: [{ path: 'a/x.txt', before: 'x' }]` → 檔案被刪除，其他新增與修改照常。
  2. 刪除前檢查：檔案已不存在、內容與 `before` 不同、是資料夾、上層是符號連結 → 回傳失敗且**沒有寫入任何檔案**（新增與修改都沒發生）；訊息分別為「要刪除的檔案已不存在，未寫入任何檔案：…」、「檔案在產生清單後已被修改，未寫入任何檔案：…」、「要刪除的檔案不是一般檔案，未寫入任何檔案：…」、「路徑經過符號連結或非資料夾，未寫入任何檔案：…」。
  3. 刪除時失敗（非 root、非 Windows 才執行：把要刪除檔案所在資料夾 `chmod 0o555`）→ 回傳「已還原本次所有變更」，先前的新增被刪除、修改還原；`finally` 把權限改回。
  4. 刪除成功但其後無其他步驟失敗的情況不需還原；另以 `context.mock.method` 讓第二個刪除拋錯，確認第一個被刪除的檔案以原內容重建。
- [ ] **Step 2：實作 `apply.ts`**。型別：

```ts
/** applyPlan 的輸入：新增、修改與（選填）刪除。 */
export interface ApplyInput {
  /** 要新增的檔案；目標已存在時失敗。 */ create: Array<{ path: string; text: string }>;
  /** 要修改的檔案與修改前後內容。 */ edits: Array<{ path: string; before: string; after: string }>;
  /** 要刪除的檔案與產生清單時的內容；刪除前比對，失敗時以此重建。 */ remove?: Array<{ path: string; before: string }>;
}
export function applyPlan({ root, plan }: { root: string; plan: ApplyInput }): ApplyResult
```

  寫入前檢查：`safeParents` 涵蓋 `[...create, ...edits, ...remove]`；`remove` 逐一 `lstat`（不存在／非 `isFile()`／讀不到／內容不等於 `before` → 對應訊息）。執行順序：新增 → 修改 → 刪除：

```ts
    for (const item of plan.remove ?? []) {
      current = item.path;
      rmSync(join(root, item.path));
      removed.push(item);
    }
```

  還原時**最先**處理刪除（反向）：

```ts
    for (const item of removed.reverse()) {
      try {
        mkdirSync(dirname(join(root, item.path)), { recursive: true });
        writeFileSync(join(root, item.path), item.before, { flag: 'wx' });
      } catch {
        failed.push(item.path);
      }
    }
```

  之後才是既有的修改還原、新增刪除與資料夾移除。檔頭與 JSDoc 補「刪除」。`RecipePlan` 型別不需要改（它沒有 `remove`，仍相容）。
- [ ] **Step 3：`sync-command.ts` 抽出兩個匯出函式**，`runSync` 改用它們（輸出逐字不變）：

```ts
/** 內容已是最新但失去執行權限的 pre-commit 改列為更新（只補權限）；sync 與 upgrade 共用。 @param input 專案根目錄與 sync 變更清單（會就地修改目標狀態）。 */
export function flagMissingExecBit({ root, plan }: { root: string; plan: SyncPlan }): void

/** sync 寫檔之後的步驟：需要時把 pre-commit 設為 755、hooksPath 狀態為 create 時設定 core.hooksPath；sync 與 upgrade 共用。 @param input 專案根目錄與 sync 變更清單。 @returns 錯誤；空陣列代表完成。錯誤訊息與現行 runSync 相同。 */
export function finishSync({ root, plan }: { root: string; plan: SyncPlan }): ConfigError[]
```

- [ ] **Step 4**：驗證指令全過（`tests/studio-kit-sync-cli.test.ts` 必須不改就通過）。
- [ ] **Step 5**：commit「applyPlan 支援刪除並在失敗時重建，sync 寫入後的權限與 hooksPath 設定抽成共用函式」。

---

## Task 5：升級的純邏輯與來源讀取

**檔案**：新增 `packages/studio-kit/src/upgrade.ts`、`upgrade-source.ts`；測試新增 `tests/studio-kit-upgrade.test.ts`。此任務只新增模組與單元測試，尚未接到 CLI。

### `upgrade.ts`（純函式，不讀寫檔案）

```ts
/** @file studio upgrade 的純邏輯：版本比較、規範合併（規則欄位取來源、專案自有欄位保留）、語意比較、範本差異、lock 計算與 studio.mjs banner 解析；不讀寫檔案。 */
import { createLock } from './lock';
import type { Lock } from './validation';

/** 專案中 studio 工具的位置。 */
export const studioBinaryPath = '.studio/studio.mjs';
/** 升級時以來源取代的規範欄位，順序也是報告 rules.changed 的順序。 */
export const replacedFields = ['schemaVersion', 'name', 'version', 'description', 'layers', 'boundaries', 'required', 'naming', 'headers', 'content', 'fixed', 'commands', 'adapters', 'sync'] as const;
/** 來源沒有時附加在最後的欄位與順序。 */
const appendedFields = ['guidelines', 'ignore', 'exceptions', 'variables'] as const;
/** 打包 banner：第一行 shebang，第二行「// studio <版本>：」。 */
const bannerPattern = /^#!\/usr\/bin\/env node\r?\n\/\/ studio (\S+?)：/;

/** 判斷值是否為一般 JSON 物件。 */
export function isJsonObject(value: unknown): value is Record<string, unknown>

/** 比較 X.Y.Z 版本（呼叫端須先驗證格式）。 @returns 負數、0、正數。 */
export function compareVersions(left: string, right: string): number {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  return 0;
}

/** 鍵排序後的 JSON，用來判斷語意是否相同（不受排版與鍵順序影響）；undefined 輸出為 'undefined'。 */
export function canonicalJson(value: unknown): string {
  const sort = (item: unknown): unknown => Array.isArray(item) ? item.map(sort)
    : isJsonObject(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, sort(item[key])])) : item;
  return JSON.stringify(sort(value)) ?? 'undefined';
}

/** 規範合併結果。 */
export interface MergedConventions {
  /** 合併後的 JSON 物件。 */ value: Record<string, unknown>;
  /** 2 空白縮排加結尾換行的文字。 */ text: string;
  /** 內容改變的欄位：replacedFields 依序，最後是 guidelines。 */ changed: string[];
  /** 開發準則取自來源或保留專案。 */ guidelines: 'source' | 'project';
  /** 由來源補上的變數鍵，依字母排序。 */ addedVariables: string[];
  /** 給使用者的補充說明。 */ notes: string[];
}

/** 合併規範：鍵順序依來源；exceptions、ignore 保留專案；variables 保留專案的值並補上來源新增的鍵；guidelines 來源非空才取來源。以 JSON 原文合併，不寫入 zod 預設值。 @param input 專案與來源 conventions.json 的 JSON 物件。 @returns 合併結果。 */
export function mergeConventions({ project, source }: { project: Record<string, unknown>; source: Record<string, unknown> }): MergedConventions {
  const fromSource = Array.isArray(source.guidelines) && source.guidelines.length > 0;
  const projectVariables = isJsonObject(project.variables) ? project.variables : {};
  const sourceVariables = isJsonObject(source.variables) ? source.variables : {};
  const addedVariables = Object.keys(sourceVariables).filter(key => !Object.hasOwn(projectVariables, key)).sort();
  /** 欄位的合併值；undefined 代表結果不含此欄位。 */
  const pick = (key: string): unknown => {
    if (key === 'guidelines') return fromSource ? source.guidelines : project.guidelines;
    if (key === 'exceptions' || key === 'ignore') return project[key];
    if (key === 'variables') {
      if (project.variables === undefined && addedVariables.length === 0) return undefined;
      return { ...projectVariables, ...Object.fromEntries(addedVariables.map(name => [name, sourceVariables[name]])) };
    }
    return source[key];
  };
  const value: Record<string, unknown> = {};
  for (const key of [...Object.keys(source), ...appendedFields.filter(key => !Object.hasOwn(source, key))]) {
    const merged = pick(key);
    if (merged !== undefined) value[key] = merged;
  }
  const changed = [...replacedFields, 'guidelines'].filter(key => canonicalJson(project[key]) !== canonicalJson(value[key]));
  const notes: string[] = [];
  if (source.exceptions !== undefined && canonicalJson(source.exceptions) !== canonicalJson(project.exceptions)) notes.push('來源的 exceptions 與專案不同，已保留專案的例外；需要時由負責人調整');
  if (source.ignore !== undefined && canonicalJson(source.ignore) !== canonicalJson(project.ignore)) notes.push('來源的 ignore 與專案不同，已保留專案的設定');
  if (addedVariables.length) notes.push(`由來源補上專案變數 ${addedVariables.join('、')}`);
  return { value, text: `${JSON.stringify(value, null, 2)}\n`, changed, guidelines: fromSource ? 'source' : 'project', addedVariables, notes };
}

/** 範本差異：來源有專案沒有為新增、內容不同為修改、專案有來源沒有為刪除；依路徑排序。 */
export function diffRecipes({ project, source }: { project: ReadonlyMap<string, string>; source: ReadonlyMap<string, string> }): {
  create: Array<{ path: string; text: string }>; edits: Array<{ path: string; before: string; after: string }>; remove: Array<{ path: string; before: string }>;
}

/**
 * 計算升級後的 lock：規範與範本依新內容雜湊；仍為固定檔的路徑沿用舊 lock 的雜湊（不替先前被竄改的固定檔核准），新加入的固定檔以 readFixed 取得的專案目前內容鎖定。
 * @param input 新規範原文、新範本（專案相對路徑 → 文字）、新規範的 fixed、舊 lock、讀取新固定檔的函式（不存在或無法核對回傳 null）、工具版本與時間。
 * @returns lock、以目前內容鎖定的新固定檔、未能鎖定的新固定檔（皆排序）。
 */
export function upgradeLock({ conventionsText, recipeTexts, fixed, previous, readFixed, tool, now }: {
  conventionsText: string; recipeTexts: Readonly<Record<string, string>>; fixed: readonly string[]; previous: Lock;
  readFixed: (path: string) => string | null; tool: string; now: Date;
}): { lock: Lock; newlyLocked: string[]; missing: string[] } {
  const fixedTexts: Record<string, string> = {};
  const missing: string[] = [];
  for (const path of fixed.filter(item => !Object.hasOwn(previous.fixed, item))) {
    const text = readFixed(path);
    if (text === null) missing.push(path);
    else fixedTexts[path] = text;
  }
  const lock = createLock({ conventionsText, fixedTexts, recipeTexts, tool, now });
  const kept = fixed.filter(path => Object.hasOwn(previous.fixed, path)).map(path => [path, previous.fixed[path]] as const);
  lock.fixed = Object.fromEntries([...Object.entries(lock.fixed), ...kept].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return { lock, newlyLocked: Object.keys(fixedTexts).sort(), missing: missing.sort() };
}

/** 兩份 lock 除 lockedAt 外是否相同；相同時升級不改寫 lock，維持冪等。 */
export function sameLock(left: Lock, right: Lock): boolean {
  const strip = ({ lockedAt: _lockedAt, ...rest }: Lock) => rest;
  return canonicalJson(strip(left)) === canonicalJson(strip(right));
}

/** 從 studio.mjs 的打包 banner 取出版本；不是打包後的檔案回傳 null。 */
export function binaryVersion(text: string): string | null {
  return bannerPattern.exec(text)?.[1] ?? null;
}
```

（`isJsonObject`、`diffRecipes` 的函式本體依 JSDoc 實作。）

### `upgrade-source.ts`（只讀取）

```ts
/** @file 讀取 studio upgrade 的來源 .studio 與專案的 .studio/recipes：逐層 lstat、不跟隨符號連結，限制檔名字元、路徑長度、深度、檔案數與大小；只讀取，錯誤訊息只含相對路徑。 */
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { maxFileBytes } from './files';
import { conventionsPath, recipesDirectory } from './lock';
import type { Skipped } from './types';
import type { ConfigError } from './validation';

/** 路徑每一段允許的字元。 */
const segmentPattern = /^[A-Za-z0-9._-]+$/;
/** 相對路徑長度上限。 */
const maxPathLength = 240;
/** recipes 底下的資料夾深度上限。 */
const maxDepth = 8;
/** 範本檔案數上限。 */
export const maxRecipeFiles = 512;
/** 範本檔案合計大小上限（位元組）。 */
export const maxRecipeBytes = 4 * 1024 * 1024;
/** 來源 .studio 內不使用的項目與原因。 */
const ignoredReasons: Readonly<Record<string, string>> = { 'lock.json': '升級後依新規範重新產生', 'studio.mjs': '改用執行中的 studio.mjs', hooks: '由升級後的 sync 重新產生' };

/** 子樹讀取結果；errors 非空代表整體拒絕。 */
export interface TreeResult {
  /** 專案相對路徑 → 文字，依路徑排序。 */ files: Map<string, string>;
  /** 拒絕原因。 */ errors: ConfigError[];
}

/** 讀取一個一般檔案：不是連結、不超過 1 MiB、不含 NUL。 @param input 根目錄、相對路徑與訊息名稱（「來源」或「專案」）。 @returns 文字或錯誤。 */
function readPlain({ base, path, label }: { base: string; path: string; label: string }): { text: string } | ConfigError {
  let info;
  try { info = lstatSync(join(base, path)); } catch { return { path, message: `${label}的此檔案無法讀取` }; }
  if (info.isSymbolicLink()) return { path, message: `${label}的此項目是符號連結；升級不跟隨符號連結` };
  if (!info.isFile()) return { path, message: `${label}的此項目不是一般檔案` };
  if (info.size > maxFileBytes) return { path, message: `${label}的此檔案超過 1 MiB` };
  const buffer = readFileSync(join(base, path));
  if (buffer.includes(0)) return { path, message: `${label}的此檔案含有二進位內容` };
  return { text: buffer.toString('utf8') };
}

/** 讀取 base 底下的 .studio/recipes/**，不跟隨符號連結；資料夾不存在時回傳空清單。 @param input 根目錄（來源資料夾或專案根目錄）與訊息名稱。 @returns 檔案與錯誤。 */
export function readRecipeTree({ base, label }: { base: string; label: string }): TreeResult {
  const files = new Map<string, string>();
  const errors: ConfigError[] = [];
  const top = recipesDirectory.slice(0, -1);
  let info;
  try { info = lstatSync(join(base, top)); } catch { return { files, errors }; }
  if (info.isSymbolicLink() || !info.isDirectory()) return { files, errors: [{ path: top, message: `${label}的此項目是符號連結或不是資料夾` }] };
  let total = 0;
  const visit = (directory: string, depth: number) => {
    if (depth > maxDepth) { errors.push({ path: directory, message: `${label}的範本資料夾超過 ${maxDepth} 層` }); return; }
    for (const entry of readdirSync(join(base, directory), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (!segmentPattern.test(entry.name) || path.length > maxPathLength) {
        errors.push({ path: `${directory}/(名稱不合法)`, message: `${label}的檔名只能使用英數字與 . _ -，路徑不超過 ${maxPathLength} 字` });
        continue;
      }
      if (entry.isSymbolicLink()) errors.push({ path, message: `${label}的此項目是符號連結；升級不跟隨符號連結` });
      else if (entry.isDirectory()) visit(path, depth + 1);
      else if (!entry.isFile()) errors.push({ path, message: `${label}的此項目不是一般檔案` });
      else {
        const result = readPlain({ base, path, label });
        if ('message' in result) errors.push(result);
        else { total += Buffer.byteLength(result.text); files.set(path, result.text); }
      }
    }
  };
  visit(top, 1);
  if (files.size > maxRecipeFiles) errors.push({ path: top, message: `${label}的範本檔案超過 ${maxRecipeFiles} 個` });
  if (total > maxRecipeBytes) errors.push({ path: top, message: `${label}的範本檔案合計超過 4 MiB` });
  return { files: new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), errors };
}

/** 升級來源。 */
export interface UpgradeSource {
  /** 來源 conventions.json 原文。 */ conventionsText: string;
  /** 來源範本（專案相對路徑 → 文字）。 */ recipes: Map<string, string>;
  /** 來源 .studio 內未使用的項目。 */ ignored: Skipped[];
}

/** 讀取升級來源：from 本身可以是使用者指定的連結（以 stat 判斷為資料夾），其下的 .studio、conventions.json 與 recipes 一律不跟隨連結；.studio 以外的內容完全不讀取。 @param input 已解析的來源資料夾絕對路徑。 @returns 來源或錯誤。 */
export function readUpgradeSource({ from }: { from: string }): { value: UpgradeSource | null; errors: ConfigError[] }
```

`readUpgradeSource` 規格：`statSync(from)` 失敗或不是資料夾 → `{ path: '(來源)', message: '找不到來源資料夾' }`；`lstat(from/.studio)` 不存在 → `{ path: '(來源)', message: '來源資料夾沒有 .studio/conventions.json' }`，是連結或不是資料夾 → `{ path: '.studio', message: '來源的此項目是符號連結或不是資料夾' }`；`readPlain({ base: from, path: conventionsPath, label: '來源' })`，不存在同樣回報「來源資料夾沒有 .studio/conventions.json」；`.studio` 內除 `conventions.json`、`recipes` 以外的項目（名稱不合法者以 `.studio/(名稱不合法)`）列入 `ignored`，原因取 `ignoredReasons`，否則「不屬於升級範圍」；最後合併 `readRecipeTree({ base: from, label: '來源' })` 的錯誤。任何錯誤時 `value` 為 `null`。

### `tests/studio-kit-upgrade.test.ts`（先寫測試）

1. `compareVersions`：`1.10.0 > 1.9.0`、`2.0.0 = 2.0.0`、`0.9.9 < 1.0.0`。
2. `canonicalJson`：鍵順序不同視為相同、陣列順序不同視為不同、`undefined` 為 `'undefined'`。
3. `mergeConventions`：
   - 規則欄位（`layers`、`boundaries`、`naming`、`headers`、`content`、`required`、`fixed`、`commands`、`adapters`、`sync`、`version`、`description`）取來源；來源沒有的規則欄位不出現在結果；
   - `exceptions`、`ignore` 保留專案（來源不同時 `notes` 各有一句）；專案沒有、來源有 → 結果沒有該欄位；
   - `variables`：專案值優先、補上來源新增鍵、`addedVariables` 排序、兩邊都沒有時不出現；
   - `guidelines`：來源非空 → 取來源、`guidelines === 'source'`；來源為空陣列或沒有 → 保留專案（含專案也沒有時不出現）、`'project'`；
   - 鍵順序依來源，`guidelines`、`ignore`、`exceptions`、`variables` 不在來源時依此順序附加；`text` 以 `\n` 結尾、2 空白縮排；
   - `changed` 只列內容不同的欄位，順序依 `replacedFields` 後接 `guidelines`；
   - 來源帶未知欄位 `foo` → 出現在 `value`（之後由 `parseConventions` 拒絕，此處只驗證不被吞掉）。
4. `diffRecipes`：新增、修改、刪除與未變的分類與排序。
5. `upgradeLock`：舊 lock 的固定檔雜湊被沿用（即使 `readFixed` 回傳不同內容）；新固定檔以 `readFixed` 內容雜湊並列入 `newlyLocked`；`readFixed` 回 `null` 列入 `missing` 且不在 `lock.fixed`；不再是固定檔的路徑被移除；`recipes` 與 `conventions` 雜湊等於 `hashText`。
6. `sameLock`：只有 `lockedAt` 不同為 true；`tool` 不同為 false。
7. `binaryVersion`：實際 `buildStudio` 產物回傳 package 版本；`src/bin.ts` 原始碼與任意文字回傳 `null`。
8. `readRecipeTree`（暫存資料夾）：正常巢狀讀取並排序；資料夾不存在回傳空；檔案是符號連結、資料夾是符號連結、`recipes` 本身是符號連結、檔名含空白、檔名含中文、超過 1 MiB、含 NUL、深度 9 層、`maxRecipeFiles + 1` 個檔案，各自回傳對應錯誤；錯誤訊息不含暫存資料夾絕對路徑。
9. `readUpgradeSource`：正常；沒有 `.studio`；`.studio` 是符號連結；`conventions.json` 是符號連結；`.studio/lock.json`、`studio.mjs`、`hooks/`、`README.md` 列入 `ignored` 並附原因；`from` 本身是指向合法來源的符號連結時可讀取；`.studio` 以外的 `apps/x.ts` 不出現在任何結果中。

- [ ] 實作並通過上述測試與驗證指令。
- [ ] commit「studio-kit 新增升級的規範合併、lock 計算與來源讀取（尚未接上指令）」。

---

## Task 6：`studio upgrade` 指令

**檔案**：新增 `packages/studio-kit/src/upgrade-report.ts`、`upgrade-command.ts`；修改 `cli.ts`、`cli-types.ts`、`bin.ts`、`sync-report.ts`（匯出 `statusLabels`）；測試新增 `tests/studio-kit-upgrade-cli.test.ts`。

### 參數（`cli-types.ts`、`cli.ts` 的 `parseArgs`）

- `CliOptions.command` 加入 `'upgrade'`；新增欄位 `/** upgrade：來源資料夾（含 .studio）。 */ from?: string;`、`/** upgrade：允許來源版本不高於專案。 */ allowDowngrade: boolean;`（預設 false）。
- `CliIo` 新增 `/** 打包後 studio.mjs 自身的絕對路徑，由 bin.ts 以 import.meta.url 提供；以原始碼或在同一程序內執行時沒有，upgrade 會拒絕。 */ binaryPath?: string;`
- `commandNames` 加入 `'upgrade'`。解析：`--from` 需要值（沒有或以 `-` 開頭 → `{ error: '--from 需要指定來源資料夾' }`）、`--allow-downgrade`；`--from=…` 形式不支援（落入「不認得的參數」）。
- 限制（依序加在既有檢查中）：
  - `--from`、`--allow-downgrade` 只能搭配 upgrade → `'--from、--allow-downgrade 只能搭配 upgrade 使用'`
  - upgrade 沒有 `--from` → `'upgrade 需要 --from <範本資料夾>'`
  - `--json` 訊息改為 `'--json 只能搭配 check、new、sync 或 upgrade 使用'`；`--yes` 改為 `'--yes 只能搭配 new、sync 或 upgrade 使用'`
- `main`：`if (options.command === 'upgrade') return runUpgrade({ root, options, io });`（放在 `sync` 之後）。
- `helpText`：指令清單加「`upgrade          依新版藍圖更新 .studio 的規範、功能範本與 studio.mjs（先列出變更，加 --yes 才寫入）`」；選項加 `--from <path>`、`--allow-downgrade`；新增「upgrade 的用法」段：`node <新版>/studio.mjs upgrade --from <範本資料夾>`、說明只更新 `.studio/` 與 sync 目標、`exceptions`／`variables`／`ignore` 保留、寫入後會檢查但不修正程式。檔頭補「studio upgrade --yes 寫入 .studio 與 sync 目標」。
- `bin.ts`：`import { fileURLToPath } from 'node:url';`，`io` 加 `binaryPath: fileURLToPath(import.meta.url)`；檔頭補一句說明。

### `upgrade-report.ts`

```ts
/** 單一檔案變更。 */
export interface UpgradeFileChange {
  /** 專案相對路徑。 */ path: string;
  /** 新增、更新或刪除。 */ action: 'create' | 'update' | 'remove';
  /** 種類：studio 工具、規範、功能範本、規範鎖定或 AI 規則同步目標。 */ kind: 'studio' | 'conventions' | 'recipe' | 'lock' | 'sync';
  /** 新內容的 hashText；刪除與 lock（含時間戳記）為 null。 */ sha256: string | null;
}
/** studio upgrade 的完整報告；--json 直接輸出此物件，欄位語意見設計文件第 1 節。 */
export interface UpgradeReport {
  from: { name: string; version: string } | null;
  to: { name: string; version: string } | null;
  studio: { from: string | null; to: string };
  files: UpgradeFileChange[];
  rules: { changed: string[]; guidelines: 'source' | 'project'; preserved: { exceptions: Array<{ rule: string; path: string; approvedBy: string }>; variables: string[]; ignore: string[] }; addedVariables: string[] };
  sync: SyncTargetState[];
  ignored: Skipped[];
  notes: string[];
  applied: boolean;
  check: CheckReport | null;
  errors: ConfigError[];
}
```

（每個欄位依 `AGENTS.md` 加繁中 JSDoc，內容取設計文件第 1 節的說明。）

- `emptyUpgradeReport({ errors, toolVersion })`：`from`／`to` 為 null、`studio: { from: null, to: toolVersion }`、其餘為空、`rules.guidelines` 為 `'project'`、`applied: false`、`check: null`。
- `exitCodeOfUpgrade(report)`：有 `errors` → 2；`check && !check.ok` → 1；否則 0。
- `formatUpgradeText({ report, color })`（以 `\n` 結尾）：
  1. 標題：`studio upgrade：<from.name> <from.version> → <to.version>（studio <studio.from ?? '未知'> → <studio.to>）`；`from`／`to` 為 null 時為 `studio upgrade`。
  2. 每個檔案一行：`+ 新增`／`~ 更新`／`- 移除` 兩空白 路徑 `（<種類>）`，種類標籤：`studio: 'studio 工具'`、`conventions: '規範'`、`recipe: '功能範本'`、`lock: '規範鎖定'`、`sync: 'AI 規則同步'`。
  3. `規則變更：<changed 以、連接>`，沒有時「規則欄位沒有變更」；`開發準則：取自來源`／`保留專案設定`。
  4. 有保留設定時：`保留專案設定：例外 N 筆、變數 a、b、ignore N 筆`，例外逐筆縮排 `• <rule>  <path>（核准：<approvedBy>）`；有 `addedVariables` 時 `補上變數：…`。
  5. `sync` 中非 `unchanged` 的項目：`AI 規則同步：` 後每項縮排並用 `sync-report.ts` 匯出的 `statusLabels`（`manual`／`skipped` 附原因）。
  6. `ignored`：`忽略來源項目：<path>（<reason>）`；`notes` 每項 `• …`；`errors` 同 `formatNewText` 的錯誤格式。
  7. 結果行：有錯誤且已寫入 →「結果：檔案已寫入，但有 N 個錯誤」；有錯誤 →「結果：有 N 個錯誤，未寫入任何檔案」；`files` 為空且沒有 `create`／`update` 的 sync 目標 → 已寫入時「結果：已是最新，沒有需要寫入的變更」，否則「結果：已是最新」；已寫入 →「結果：已套用 N 項變更」；否則「結果：尚未寫入；確認清單後加上 --yes 套用」。
  8. 有 `check` 時空一行接 `formatText({ report: check, color })`。

### `upgrade-command.ts`

檔頭：`/** @file studio upgrade 子指令：確認執行中的是打包後的 studio.mjs、專案 .studio 已核准、來源合法後，算出 .studio 與 sync 目標的變更清單；加 --yes 時以單一 applyPlan 寫入、補上 hook 設定並完整檢查（不執行外部指令）。只寫入 .studio 與 sync 管理的檔案，訊息只含相對路徑。 */`

常數：`maxBinaryBytes = 8 * 1024 * 1024`；`notBundledMessage = '目前執行的不是打包後的 studio.mjs，無法安裝到專案；請以 node <新版>/studio.mjs upgrade 執行'`。

`runUpgrade({ root, options, io })` 與 `runNew` 相同的外殼：`emit` 依 `--json` 輸出並回傳 `exitCodeOfUpgrade`；`written` 記錄寫入後的報告；例外時若已寫入回報 `{ path: '(檢查)', message: '檔案已寫入，但寫入後的步驟失敗；請執行 studio check 確認' }`，否則 `{ path: '(讀取)', message: '讀取規範、範本或專案檔案失敗' }`；`--debug` 時輸出堆疊。

`executeUpgrade` 依序（`fail(errors, partial)` = 以 `emptyUpgradeReport` 加上已知的 `from`／`to` 輸出）：

1. **執行中的 studio.mjs**：`io.binaryPath` 未提供、`statSync` 不是檔案、超過 `maxBinaryBytes`、或 `binaryVersion(text) === null` → `fail([{ path: '(studio.mjs)', message: notBundledMessage }])`。
2. **專案**：`lstat(root/.studio)` 是連結或不是資料夾 → `fail([{ path: '.studio', message: '專案的 .studio 是符號連結或不是資料夾，請先修正後再升級' }])`。讀 `conventions.json`、`parseConventions`，失敗 → `fail(errors)`。`from = { name, version }`。`listing = listFiles({ root })`；`approvalErrors` 非空 → `fail([{ path: '.studio', message: '專案的 .studio 與 lock.json 不一致（有未經核准的修改），請由負責人確認並執行 studio lock 後再升級' }, ...unapproved], { from })`。之後 `previousLock = parseLock(readFileSync(lockPath)).value`（已驗證過）。
3. **來源**：`readUpgradeSource({ from: resolve(io.cwd, options.from) })`，錯誤 → `fail(errors, { from })`。
4. **合併**：專案原文 `JSON.parse`（去 BOM）；來源原文解析失敗或不是物件 → `fail([{ path: '來源 conventions.json', message: '不是合法的 JSON 物件' }], { from })`。`merged = mergeConventions(...)`；`parseConventions(merged.text)` 失敗 → 每個錯誤路徑加前綴 `來源 conventions.json:` 後 `fail`。`to = { name, version }`。名稱不同 → `fail([{ path: '來源 conventions.json:name', message: \`來源規範名稱 ${to.name} 與專案的 ${from.name} 不同，不是同一套藍圖，未升級任何檔案\` }], { from, to })`。
5. **範本**：`loadAllRecipes({ files: source.recipes, conventions })` 有錯誤 → 路徑加前綴 `來源 recipes/` 後 `fail`。
6. **專案範本**：`readRecipeTree({ base: root, label: '專案' })` 有錯誤 → `fail`。`recipes = diffRecipes(...)`；`conventionsChanged = canonicalJson(projectRaw) !== canonicalJson(merged.value)`；`governanceChanged = conventionsChanged || recipes 有任何變更`。
7. **版本閘門**（`--allow-downgrade` 時跳過）：`order = compareVersions(to.version, from.version)`；`order < 0` → `來源版本 ${to.version} 低於專案目前的 ${from.version}；確定要降版請加上 --allow-downgrade`；`order === 0 && governanceChanged` → `來源版本 ${to.version} 與專案相同，但規範或功能範本內容不同；請提高來源的 version，或加上 --allow-downgrade 強制套用`；路徑皆為 `來源 conventions.json:version`。
8. **studio.mjs**：`lstat(root/.studio/studio.mjs)`：不存在 → 新增；存在但不是一般檔案或超過 `maxBinaryBytes` → `fail([{ path: studioBinaryPath, message: '專案的 studio.mjs 不是一般檔案，請先移除後再升級' }], { from, to })`；內容與執行中的檔案不同 → 修改（`before` 為 utf8 文字）。
9. **sync**：`planSync({ conventions, recipes: loaded.recipes.map(item => item.recipe), readText: path => readRegularFile({ root, path }), hooksPath: readHooksPath({ root }), targetInfo: syncTargetInspector({ root }) })`；有計畫時 `flagMissingExecBit({ root, plan })`。
10. **lock**：`conventionsText = conventionsChanged ? merged.text : projectText`；`upgradeLock({ conventionsText, recipeTexts: Object.fromEntries(source.recipes), fixed: conventions.fixed, previous: previousLock, readFixed, tool: toolVersion, now: new Date() })`，其中 `readFixed = path => { const text = readRegularFile({ root, path }); return text !== null && Buffer.byteLength(text) <= maxFileBytes ? text : null; }`；`newlyLocked` 每項加 note「新加入的固定檔 X 以專案目前內容鎖定」，`missing` 每項加「新加入的固定檔 X 不存在或無法核對，未鎖定；檢查會回報此問題」；`!sameLock(lock, previousLock)` 時把 lock 列為修改（`after = JSON.stringify(lock, null, 2) + '\n'`）。
11. **組成清單與報告**：

```ts
const create = [...recipes.create, ...studioCreate, ...(sync?.create ?? [])];
const edits = [...conventionsEdit, ...recipes.edits, ...studioEdit, ...(sync?.edits ?? []), ...lockEdit];
const remove = recipes.remove;
const kindOf = (path: string): UpgradeFileChange['kind'] => path === studioBinaryPath ? 'studio' : path === conventionsPath ? 'conventions' : path === lockPath ? 'lock' : path.startsWith(recipesDirectory) ? 'recipe' : 'sync';
const files: UpgradeFileChange[] = [
  ...create.map(file => ({ path: file.path, action: 'create' as const, kind: kindOf(file.path), sha256: hashText(file.text) })),
  ...edits.map(edit => ({ path: edit.path, action: 'update' as const, kind: kindOf(edit.path), sha256: edit.path === lockPath ? null : hashText(edit.after) })),
  ...remove.map(item => ({ path: item.path, action: 'remove' as const, kind: 'recipe' as const, sha256: null })),
].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
```

   `rules.preserved`：`exceptions` 取合併後規範的 `{ rule, path, approvedBy }`、`variables` 取鍵名、`ignore` 原樣；`notes = [...merged.notes, ...lock 的 notes]`；`studio = { from: binaryVersion(現有文字) ?? null, to: toolVersion }`；`ignored = source.ignored`；`sync = sync?.targets ?? []`。
12. 未加 `--yes` → `emit(report)`。
13. 加 `--yes`：`applyPlan({ root, plan: { create, edits, remove } })` 失敗 → `emit({ ...report, errors: [{ path: '(寫入)', message }] })`。成功 → `markWritten`；移除刪除後留下的空資料夾：

```ts
/** 刪除範本檔後，往上移除 .studio/recipes 底下變空的資料夾；非空或失敗即停止，不影響結果。 */
function pruneEmptyDirectories({ root, paths }: { root: string; paths: string[] }): void {
  for (const path of paths) {
    let directory = path.slice(0, path.lastIndexOf('/'));
    while (directory.startsWith(recipesDirectory)) {
      try { rmdirSync(join(root, directory)); } catch { break; }
      directory = directory.slice(0, directory.lastIndexOf('/'));
    }
  }
}
```

   有 sync 計畫時 `finishSync`，錯誤 → `emit({ ...report, applied: true, errors })`。最後 `listFiles`、`checkProject({ conventionsText: 讀回的規範, lockText: 讀回的 lock, files, skipped, read: createReader({ root }), changed: null, loadTypeScript: typeScriptLoader({ root }), syncTargetInfo: syncTargetInspector({ root }) })`、`buildReport({ result, commands: [], mode: 'full', toolVersion })`（`listing.git` 為 false 時同 `runCheck` 在 notes 前加說明），`emit({ ...report, applied: true, check })`。

> 注意：升級流程只能呼叫 `listFiles`（`git ls-files`）、`readHooksPath`（`git rev-parse`、`git config --get`）與 `finishSync` 的 `setHooksPath`（`git config core.hooksPath`），**不可**呼叫 `changedFiles`／`stagedFiles`；runner 會在不可信專案上執行 upgrade。

### `tests/studio-kit-upgrade-cli.test.ts`（先寫測試）

輔助：`buildStudio` 建到暫存資料夾（同 `studio-kit-sync-cli.test.ts`）、`cli({ cwd, args })` 用 `isolatedEnv()`。`project()`：複製 `tests/fixtures/studio-kit/nest-recipes` 到暫存資料夾、`conventions.json` 加 `"sync": {}`、`exceptions: [{ rule: 'naming', path: 'apps/api/src/Legacy.ts', reason: '舊程式待改名', approvedBy: '王小明' }]`、`variables: { team: 'core' }`、`ignore: ['tmp/**']`，`.studio/studio.mjs` 寫入假的舊版 `#!/usr/bin/env node\n// studio 0.0.1：舊版\n`，`git init`、`lock`、`sync --yes`。`source({ mutate })`：複製同一個 fixture 的 `.studio` 到另一個暫存資料夾，`version` 改成 `1.1.0` 並套用 `mutate`。`businessDigest(root)`：除 `.studio/`、`AGENTS.md`、`CLAUDE.md`、`.claude/`、`.git/` 以外所有檔案的路徑與內容雜湊。

1. 參數：`upgrade` 沒有 `--from` → 2、stderr 含「upgrade 需要 --from」；`check --from x` → 2；`check --allow-downgrade` → 2；`--from` 沒有值 → 2。
2. 非打包執行：同一程序呼叫 `main({ argv: ['upgrade', '--from', src, '--json', '--root', root], io })`（不提供 `binaryPath`）→ 2，報告 `errors[0].message` 含「不是打包後的 studio.mjs」，專案沒有任何變更。
3. 預覽不寫入：`files` 含 `.studio/conventions.json`（update, conventions）、`.studio/studio.mjs`（update, studio）、`.studio/lock.json`（update, lock, sha256 null）、新增／修改／刪除的範本（來源新增 `recipes/report-page/**`、修改 `api-module/recipe.json` 的 description、刪除 `ui-component/**`）、`AGENTS.md`（update, sync）；`applied` false、`check` null；專案所有檔案的內容不變。
4. `--yes`：結束碼 0；`conventions.json` 的規則欄位等於來源；`exceptions`、`ignore`、`variables.team` 保留；來源新增的 `variables.region` 被補上並列在 `rules.addedVariables`；`ui-component` 資料夾已不存在；`.studio/studio.mjs` 與打包產物逐位元組相同；`check --json` 結束碼 0 且沒有 `lock`／`sync` finding；AGENTS.md 管理區塊含新版範本、區塊外手寫內容保留；`businessDigest` 前後相同。
5. guidelines：來源 `guidelines` 非空 → 結果取來源、`rules.guidelines === 'source'`；來源沒有 guidelines、專案有 → 保留專案、`'project'`。
6. 冪等：`--yes` 後再對同一來源 `--yes` → 結束碼 0、`files` 為空、`sync` 全為 `unchanged`（hooksPath 為 unchanged）、`lock.json` 內容（含 `lockedAt`）不變、文字輸出含「已是最新」。
7. 寫入後檢查：來源的 `headers` 新增 `{ include: 'apps/api/src/**/*.ts', pattern: '^// LICENSE', message: '須有授權標頭' }`，讓 fixture 既有的 `apps/api/src/app.module.ts` 違規 → 結束碼 1、`applied` true、`check.ok` false 且 findings 含該檔的 `headers`、檔案內容未被改。
8. 未核准：lock 後改 `conventions.json` 的 description → 2、錯誤含「有未經核准的修改」與 lock 訊息、沒有寫入；刪除 `lock.json` → 2；改某個範本檔 → 2。
9. 版本閘門：來源 `0.9.0` → 2 且訊息含 `--allow-downgrade`；加 `--allow-downgrade` → 0 且寫入；來源 `1.0.0` 且內容與專案相同 → 0、只更新 `studio.mjs`；來源 `1.0.0` 但改了 naming → 2；名稱不同 → 2 且含「不是同一套藍圖」（加 `--allow-downgrade` 仍為 2）。
10. 來源不合法：`conventions.json` 不是 JSON、多一個未知欄位、naming 的 regex 不合法、範本使用未宣告的佔位符 → 皆為 2、錯誤路徑分別以「來源 conventions.json」或「來源 recipes/」開頭、沒有寫入。
11. 來源安全：`recipes/x` 為指向來源外資料夾的符號連結、`recipe.json` 為符號連結、`.studio` 為符號連結、檔案超過 1 MiB、含 NUL、檔名含空白 → 皆為 2 且沒有寫入；來源有 `.studio/lock.json`、`.studio/hooks/pre-commit`、`.studio/README.md` → 列入 `ignored`、內容不影響結果；來源有 `apps/evil.ts` → 專案沒有出現這個檔案。報告 JSON 不含來源或專案的絕對路徑。
12. 專案端安全：專案 `.studio/recipes/api-module/extra.txt` 是符號連結 → 2；專案 `.studio/studio.mjs` 是資料夾 → 2。
13. 失敗還原（非 root、非 Windows）：來源刪除 `ui-component`，把專案 `.studio/recipes/ui-component` 設為 `0o555` → 2、訊息含「已還原本次所有變更」；`conventions.json`、`lock.json`、`studio.mjs`、AGENTS.md、範本全部與升級前相同；`finally` 還原權限。
14. `--json`：0、1、2 三種結束碼都輸出可解析的報告；文字輸出（不加 `--json`）含標題「studio upgrade：nest-recipes 1.0.0 → 1.1.0」與「結果：」行。
15. hook 仍可用：升級後 `git config --get core.hooksPath` 為 `.studio/hooks`、pre-commit 為 755；`git add` 命名違規的 `apps/api/src/BadName.ts` 後 `git commit` 被擋（結束碼非 0）；改為合規的 `apps/api/src/good-name.ts`（內容 `/** @file 測試。 */\n`）可提交。
16. Node 版本：`versionGateExitCode({ major: 22, argv: ['upgrade', '--from', 'x'] }) === 2`。

- [ ] 實作，相關測試與驗證指令全過。
- [ ] commit「studio-kit 新增 upgrade 指令：依新版藍圖更新 .studio 規範、範本與 studio.mjs，重新 sync、lock 並檢查」。

---

## Task 7：預覽過期改以錯誤代碼判斷

**檔案**：`apps/runner/src/studio-runner.ts`、`project-studio.ts`、`main.ts`；`apps/api/src/runner.ts`、`workspace.service.ts`；測試 `tests/runner-project.test.ts`、`tests/runner-rpc.test.ts`、`tests/project-service.test.ts`（修改與追加）。

- [ ] **Step 1：runner**。`studio-runner.ts`：

```ts
/** 機器可讀的錯誤代碼；API 依此判斷，不比對訊息文字。 */
export type SafeErrorCode = 'stale-digest';

/** 可直接回報給使用者的錯誤；訊息不含路徑、憑證或內部細節，code 讓 API 分辨需要特別處理的情況（目前只有預覽過期）。 */
export class SafeError extends Error {
  /** 錯誤代碼；一般錯誤沒有。 */ readonly code: SafeErrorCode | undefined;
  constructor(message: string, code?: SafeErrorCode) {
    super(message);
    this.code = code;
  }
}
```

  `project-studio.ts` 的 `runNew`：`throw new SafeError('功能清單已變更，請重新預覽', 'stale-digest')`。`main.ts` 專案方法的錯誤回應改為 `JSON.stringify({ message, ...(error instanceof SafeError && error.code ? { code: error.code } : {}) })`。
- [ ] **Step 2：API**。`runner.ts`：

```ts
/** runner 回報的失敗；message 為 runner 的安全訊息（可直接顯示），code 為機器可讀代碼（例如 stale-digest）。 */
export class RunnerError extends Error {
  /** runner 提供的代碼；沒有時為 undefined。 */ readonly code: string | undefined;
  constructor({ message, code }: { message: string; code?: string }) {
    super(message);
    this.name = 'RunnerError';
    this.code = code;
  }
}
```

  `rpc` 的 `data` 型別加 `code?: unknown`；`if (!response.ok) throw new RunnerError({ message: data.message ?? 'Codex 執行器無法連線', code: typeof data.code === 'string' ? data.code : undefined });`。`workspace.service.ts` 刪除 `staleFeatureMessage`，新增 `/** runner 回報預覽過期的錯誤代碼。 */ const staleDigestCode = 'stale-digest';`，`projectFeature` 改為 `if (error instanceof RunnerError && error.code === staleDigestCode) throw new ConflictException(error.message);`。
- [ ] **Step 3：測試**：
  - `runner-project.test.ts`「runNew 套用但指紋不符」追加斷言 `error.code === 'stale-digest'`；其他 SafeError 的 `code` 為 `undefined`。
  - `runner-rpc.test.ts`：runner 回 `400 { message: 'x', code: 'stale-digest' }` → 丟出 `RunnerError`，`code === 'stale-digest'`、`message === 'x'`；只有 `message` → `code` 為 `undefined`；長時間傳輸（`postLong`）與 fetch 兩種路徑都測。
  - `project-service.test.ts`：`mockRunner` 的錯誤回應改為 `{ message, ...(error instanceof api.SafeError && error.code ? { code: error.code } : {}) }`；「預覽過期為 409」的測試改為 `throw new api.SafeError(staleMessage, 'stale-digest')`；新增「訊息與過期訊息相同但沒有代碼 → 400」證明不再比對文字。
- [ ] **Step 4**：驗證指令全過。
- [ ] commit「runner 以錯誤代碼回報預覽過期，API 不再比對訊息文字」。

---

## Task 8：runner `runner/projectUpgrade`

**檔案**：新增 `apps/runner/src/project-upgrade.ts`；修改 `studio-runner.ts`（`runStudio` 守門）、`project-builder.ts`（匯出 `blueprintFileSchema` 與 `writeFiles`，內容不變）、`main.ts`；測試新增 `tests/runner-upgrade.test.ts`。

### `runStudio` 守門（`studio-runner.ts`）

```ts
/** upgrade 來源暫存資料夾的名稱前綴；runStudio 只接受 runner 自己以 mkdtemp 在系統暫存資料夾建立的這種資料夾作為 --from。 */
export const upgradeSourcePrefix = 'studio-upgrade-';
/** mkdtemp 產生的完整名稱（前綴加 6 碼）。 */
const upgradeSourceName = /^studio-upgrade-[A-Za-z0-9]{6}$/;
/** 禁止透過 runStudio 使用的旗標：--changed／--staged 會呼叫 git diff（可能執行專案 .git/config 的 filter 驅動）；--allow-downgrade 只給開發者在本機使用，Studio 永遠不降版。 */
const forbiddenFlags = ['--changed', '--staged', '--allow-downgrade'];

/** 驗證 --from：只能出現一次、只能搭配 upgrade、不可用 --from= 形式，值必須是 realpath(os.tmpdir()) 底下名稱符合 studio-upgrade-XXXXXX 的實際資料夾（存在、不是連結、realpath 等於自身）；避免把主機上任意資料夾當作升級來源。 @param args studio 參數。 */
async function checkUpgradeSource(args: string[]): Promise<void> {
  const positions = args.flatMap((arg, index) => (arg === '--from' || arg.startsWith('--from=') ? [index] : []));
  if (!positions.length) return;
  const reject = new SafeError('不允許的 studio 參數');
  if (positions.length > 1 || args[positions[0]] !== '--from' || args[0] !== 'upgrade') throw reject;
  const value = args[positions[0] + 1];
  const base = await realpath(tmpdir());
  if (!value || dirname(value) !== base || !upgradeSourceName.test(basename(value))) throw reject;
  try {
    const info = await lstat(value);
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(value) !== value) throw reject;
  } catch { throw reject; }
}
```

  `runStudio` 在禁止旗標檢查後 `await checkUpgradeSource(args);`，並更新 JSDoc 的安全邊界說明（新增：`upgrade` 只能以 runner 自建的暫存資料夾為來源）。

### `project-upgrade.ts`

```ts
/** @file 在沙盒外以映像內的 studio.mjs 對已建案專案執行 studio upgrade：API 送來的 .studio 規範與功能範本寫進 runner 自己建立的系統暫存資料夾作為來源，執行後一律刪除；專案內容視為不可信，錯誤訊息為固定文字、不含路徑。 */
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { blueprintFileSchema, writeFiles } from './project-builder.js';
import { projectRoot } from './project-studio.js';
import { parseJson, runStudio, SafeError, upgradeSourcePrefix, type RunResult } from './studio-runner.js';

/** 升級報告輸出上限（位元組）；含寫入後的完整檢查報告，須小於 runSafe 的 4 MiB maxBuffer。 */
const maxReportBytes = 3 * 1024 * 1024;
/** 預覽逾時（毫秒）。 */
const previewTimeoutMs = 120_000;
/** 套用逾時（毫秒）：寫入後還要完整檢查。API 的 runner/projectUpgrade 逾時須大於兩者總和。 */
const applyTimeoutMs = 180_000;
/** 升級來源總大小上限（位元組），與建案相同。 */
const maxTotalBytes = 640 * 1024;
/** 預覽過期的訊息。 */
const staleMessage = '升級清單已變更，請重新預覽';

/** 升級來源只接受規範與功能範本；lock、studio.mjs、hooks、.git 與業務檔案都不能進來。API 端有相同規則。 @param path 已通過安全字元檢查的相對路徑。 @returns 是否允許。 */
export function isUpgradeSourcePath(path: string): boolean {
  return path === '.studio/conventions.json' || (path.startsWith('.studio/recipes/') && path.length > '.studio/recipes/'.length);
}

/** runner/projectUpgrade 的輸入。 */
export const upgradeInputSchema = z.object({
  sessionId: z.uuid(),
  files: z.array(blueprintFileSchema).min(1).max(200)
    .refine(files => files.every(file => isUpgradeSourcePath(file.path)), { error: '升級來源只能包含 .studio/conventions.json 與 .studio/recipes/ 底下的檔案' })
    .refine(files => files.some(file => file.path === '.studio/conventions.json'), { error: '升級來源缺少 .studio/conventions.json' })
    .refine(files => new Set(files.map(file => file.path.toLowerCase())).size === files.length, { error: '檔案路徑重複' })
    .refine(files => files.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0) <= maxTotalBytes, { error: '升級來源內容過大' }),
  digest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();

/** studio upgrade --json 的報告；只列出 runner 驗證或計算指紋用到的欄位，其餘原樣轉交。 */
export interface UpgradeReport {
  /** 專案目前的規範。 */ from: unknown;
  /** 來源規範。 */ to: unknown;
  /** 檔案變更（含新內容雜湊）。 */ files: unknown[];
  /** 規則欄位變更與保留設定。 */ rules: unknown;
  /** AI 規則同步目標狀態。 */ sync: unknown[];
  /** 是否已寫入。 */ applied: boolean;
  /** 拒絕或寫入錯誤。 */ errors: unknown[];
  /** 其他欄位（studio、ignored、notes、check）原樣轉交。 */ [key: string]: unknown;
}

/** 變更清單指紋：files 含每個新內容的雜湊（lock 除外），規則與 sync 狀態也在內，任何內容差異都會改變指紋。 @param report 預覽報告。 @returns sha256 十六進位。 */
export function digestOfUpgrade(report: UpgradeReport): string {
  const { from, to, files, rules, sync } = report;
  return createHash('sha256').update(JSON.stringify({ from, to, files, rules, sync })).digest('hex');
}

/** 解析 upgrade --json：結束碼 0／1／2、輸出在上限內、形狀正確才接受；解析前把暫存來源與專案的絕對路徑換成佔位文字。 @param input 執行結果與要遮蔽的路徑。 @returns 報告或 null。 */
function parseUpgradeReport({ result, hide }: { result: RunResult; hide: Array<[string, string]> }): UpgradeReport | null {
  if (![0, 1, 2].includes(result.code) || Buffer.byteLength(result.stdout) > maxReportBytes) return null;
  let text = result.stdout;
  for (const [path, label] of hide) text = text.replaceAll(JSON.stringify(path).slice(1, -1), label);
  const report = parseJson<UpgradeReport>(text);
  return report && !Array.isArray(report) && Array.isArray(report.files) && Array.isArray(report.errors) && Array.isArray(report.sync) && typeof report.applied === 'boolean' ? report : null;
}

/** 預覽或套用升級：沒有 digest 只預覽並回傳指紋；有 digest 時必須與重新預覽的指紋相同，預覽有錯誤時不寫入，否則以 --yes 寫入。暫存來源在所有路徑都會刪除。 @param input 工作區與未驗證的輸入。 @returns 報告與指紋。 */
export async function runUpgrade({ workspace, value }: { workspace: string; value: unknown }): Promise<{ report: UpgradeReport; digest: string }> {
  const { sessionId, files, digest } = upgradeInputSchema.parse(value);
  const root = await projectRoot({ workspace, sessionId });
  const source = await mkdtemp(join(await realpath(tmpdir()), upgradeSourcePrefix));
  try {
    try { await writeFiles({ dir: source, files }); }
    catch { throw new SafeError('無法準備升級來源'); }
    const hide: Array<[string, string]> = [[source, '<來源>'], [root, '<專案>']];
    const args = ['upgrade', '--from', source, '--json'];
    const preview = parseUpgradeReport({ result: await runStudio({ root, args, timeoutMs: previewTimeoutMs }), hide });
    if (!preview) throw new SafeError('無法產生升級預覽');
    const current = digestOfUpgrade(preview);
    if (digest === undefined) return { report: preview, digest: current };
    if (digest !== current) throw new SafeError(staleMessage, 'stale-digest');
    // 真正的寫入防線：重新預覽有錯誤（未核准、來源不合法、版本閘門）時一律不寫入，只回報預覽
    if (preview.errors.length) return { report: preview, digest: current };
    const result = await runStudio({ root, args: [...args, '--yes'], timeoutMs: applyTimeoutMs });
    const applied = parseUpgradeReport({ result, hide });
    if (!applied) throw new SafeError(result.code === -1 ? '無法套用升級：逾時或無法執行，請執行驗收確認專案狀態' : '無法套用升級，請執行驗收確認專案狀態');
    return { report: applied, digest: current };
  } finally { await rm(source, { recursive: true, force: true }); }
}
```

（`mkdtemp` 的父資料夾已 `realpath`，所以 `source` 本身就是 realpath，與 `checkUpgradeSource` 的比對一致。）

### `main.ts`

- `projectMethods` 加入 `'runner/projectUpgrade'`；`runProjectMethod` 加 `if (method === 'runner/projectUpgrade') return runUpgrade({ workspace, value: params });`（放在 `projectNew` 之後）。錯誤處理沿用 Task 7 的 `{ message, code }`。

### `tests/runner-upgrade.test.ts`（先寫測試）

`before`：`buildTestStudio()`、`tempWorkspace()`，並在**同一個** hook 內建立私有暫存資料夾後設定 `process.env.TMPDIR`（`os.tmpdir()` 每次呼叫都讀環境變數）。建案輔助同 `tests/runner-project.test.ts`，但 nest-recipes 的 `conventions.json` 加 `"sync": {}`。來源輔助：`readTree({ dir: 'tests/fixtures/studio-kit/nest-recipes/.studio', … })` 轉成 `.studio/…` 路徑，`conventions.json` 改 `version: '1.1.0'` 並修改 `description`；`leftovers()` 回傳 TMPDIR 內以 `studio-upgrade-` 開頭的項目。

1. 預覽：回傳 `{ report, digest }`，`report.applied === false`、`files` 含 `.studio/conventions.json`；專案 `conventions.json` 未變；`leftovers()` 為空。
2. 套用：以預覽指紋套用 → `applied === true`、專案 `conventions.json` 的 `version` 為 `1.1.0`、`.studio/studio.mjs` 與 `await studioBinary()` 逐位元組相同（建案時兩者已相同，所以先把專案 `.studio/studio.mjs` 改寫成假的舊版 banner；studio.mjs 不在 lock 內，不必重新 lock）、`report.check.ok === true`；`leftovers()` 為空。
3. 指紋不符：`SafeError`、`code === 'stale-digest'`、未寫入、`leftovers()` 為空。
4. 冪等：套用後以同一來源預覽 → `files` 為空；以該指紋套用 → `applied === true`、檔案未變。
5. 被竄改的專案：lock 後改專案 `conventions.json` → 預覽的 `report.errors` 非空；以其指紋套用 → `applied === false`、專案未被改寫。
6. 輸入白名單（`ZodError`）：路徑 `apps/x.ts`、`.studio/lock.json`、`.studio/studio.mjs`、`.studio/hooks/pre-commit`、`.STUDIO/conventions.json`、`.studio/recipes/../x`、`.studio/recipes/`；缺 `conventions.json`；大小寫重複；總量超過 640 KiB；`digest` 格式錯；多餘欄位。這些都不會建立暫存資料夾（`leftovers()` 為空）。
7. `runStudio` 守門：`--from` 指向專案資料夾、`/tmp/other`、暫存資料夾內名稱不符（`studio-upgrade-x`）、符合名稱但為符號連結、不存在、出現兩次、`--from=<暫存>`、搭配 `check` → `SafeError('不允許的 studio 參數')`；`['upgrade', '--from', 合法暫存, '--allow-downgrade']` 拒絕；`--changed`、`--staged` 仍拒絕。
8. 惡意 `.git/config`：專案 `.git/config` 加 `[core]\n\tfsmonitor = <腳本>` 與 `[filter "x"]\n\tclean = <腳本>`，`.gitattributes` 寫 `* filter=x`；腳本為 `#!/bin/sh\ntouch <標記>\ncat`（755）。預覽與套用都成功（斷言 `applied === true`），標記檔不存在。
9. 輸出不含路徑：預覽與套用的 `JSON.stringify(report)` 不含 `workspace.dir`、專案 realpath 或 TMPDIR。
10. 暫存清除：`STUDIO_BIN` 暫時指向不存在的檔案 → `SafeError('找不到 studio.mjs…')` 且 `leftovers()` 為空（`finally` 還原 `STUDIO_BIN`）；專案不存在的 session → `SafeError('找不到有效的專案工作區')`，不建立暫存。

- [ ] 實作並通過 `node --import tsx --test tests/runner-upgrade.test.ts tests/runner-project.test.ts tests/runner-studio.test.ts` 與驗證指令。
- [ ] commit「runner 新增 projectUpgrade：以自建暫存資料夾為來源執行 studio upgrade，限制 --from 並禁止降版」。

---

## Task 9：API 升級預覽與套用

**檔案**：`apps/api/src/project-blueprints.ts`、`workspace.service.ts`、`controller.ts`、`validation.ts`、`runner.ts`；測試 `tests/project-service.test.ts`、`tests/runner-rpc.test.ts`（追加）。

- [ ] **Step 1：`runner.ts`**。`methodTimeoutMs` 加 `'runner/projectUpgrade': 360_000`，註解補「runner/projectUpgrade：預覽 120 秒 + 套用 180 秒（含完整檢查）= 300 秒，加餘裕取 360 秒」；`projectMethods` 與 `writingMethods` 都加入 `runner/projectUpgrade`。
- [ ] **Step 2：`validation.ts`**：

```ts
/** 升級到藍圖新版：目標版本與（套用時）使用者確認過的預覽指紋。 */
export const blueprintUpgradeInput = z.object({ version: blueprintVersionInput, digest: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
```

- [ ] **Step 3：`project-blueprints.ts`**：

```ts
/** 比較 X.Y.Z 版本（呼叫端須先驗證格式）。 @returns 負數、0、正數。 */
export function compareVersions(left: string, right: string): number

/** 升級來源只送規範與功能範本；與 runner 的 isUpgradeSourcePath 相同（API 不依賴 runner 套件，故重複定義）。 */
export function isUpgradeSourcePath(path: string): boolean

/** 依聊天快照與目標版本展開升級來源：目標版本須比快照新；沿用「比較版本」的能力篩選（目標版本未提供的能力移除），以原專案代號展開並注入開發準則，只取 .studio 的規範與功能範本。 @param input 聊天與目標版本。 @returns 送給 runner 的檔案、套用成功後寫回的選擇快照與能力差異。 */
export async function planProjectUpgrade({ session, version }: { session: Session; version: string }) {
  const current = await sessionBlueprint(session);
  if (compareVersions(version, current.selection.blueprint!.version) <= 0) throw new BadRequestException('只能升級到比目前更新的藍圖版本');
  const next = await loadBlueprint({ id: current.templateId, version });
  const template = await findTemplate(current.templateId);
  const selection = selectionSnapshot({ template, selected: current.selection.capabilities.filter(id => next.published.items.some(item => item.id === id)), published: next.published });
  const rendered = renderBlueprint({ ...current, ...selection, release: next });
  return {
    files: rendered.files.filter(file => isUpgradeSourcePath(file.path)),
    selection: { ...selection, blueprint: { name: current.name, version: next.manifest.version, digest: next.digest } } satisfies SessionSelection,
    addedCapabilities: selection.capabilities.filter(id => !current.selection.capabilities.includes(id)),
    removedCapabilities: current.selection.capabilities.filter(id => !selection.capabilities.includes(id)),
  };
}
```

  檔頭補「並為升級展開目標版本的規範與功能範本」。
- [ ] **Step 4：`workspace.service.ts`** 新增（放在 `projectFeature` 之後）：

```ts
  /** 預覽或套用藍圖升級：沒有 digest 只預覽、不加鎖；套用時與功能骨架相同的互斥與任務檢查，runner 回報已寫入後把聊天的藍圖快照改成目標版本。 @param input 聊天識別碼與未驗證的請求內容。 @returns runner 報告、指紋與能力增減。 */
  async upgradeProject({ id, value }: { id: string; value: unknown }) {
    const { version, digest } = parse({ schema: blueprintUpgradeInput, value });
    const session = await this.blueprintSession(id);
    const plan = await planProjectUpgrade({ session, version });
    /** 能力增減只供畫面說明；內容差異已反映在 runner 的變更清單與指紋。 */
    const capabilities = { addedCapabilities: plan.addedCapabilities, removedCapabilities: plan.removedCapabilities };
    if (!digest) {
      try { return { ...await rpc<UpgradeResult>({ method: 'runner/projectUpgrade', params: { sessionId: id, files: plan.files } }), ...capabilities }; }
      catch (error) { throw new BadRequestException(error instanceof Error ? error.message : '無法預覽藍圖升級'); }
    }
    if (this.ticking || this.projectOperations.has(id)) throw new ConflictException('任務或專案操作正在進行，請稍後再試');
    this.ticking = true;
    this.projectOperations.add(id);
    try {
      const latest = await Job.findOne({ where: { sessionId: id }, order: [['createdAt', 'DESC']] });
      const pending = await Job.count({ where: { sessionId: id, state: { [Op.in]: ['queued', 'dispatching', 'running', 'waiting_quota'] } } });
      if (pending || latest?.state === 'cancelled') throw new ConflictException('請在任務停止後再升級藍圖');
      let result: UpgradeResult;
      try { result = await rpc<UpgradeResult>({ method: 'runner/projectUpgrade', params: { sessionId: id, files: plan.files, digest } }); }
      catch (error) {
        if (error instanceof RunnerError && error.code === staleDigestCode) throw new ConflictException(error.message);
        throw new BadRequestException(error instanceof Error ? error.message : '無法升級藍圖');
      }
      if (result.report.applied) {
        try { await session.update({ selection: plan.selection }); }
        catch { throw new BadRequestException('專案已升級，但無法更新聊天的藍圖紀錄；請重新整理後再執行一次升級，不會重複寫入'); }
        finally { this.emit({ type: 'refresh', sessionId: id }); }
      }
      return { ...result, ...capabilities };
    } finally { this.ticking = false; this.projectOperations.delete(id); }
  }
```

  檔內新增型別：`/** runner/projectUpgrade 的回應；只取 API 需要判斷的欄位，其餘原樣轉交畫面。 */ interface UpgradeResult { /** studio upgrade 報告。 */ report: { applied: boolean; [key: string]: unknown }; /** 預覽指紋。 */ digest: string }`。匯入 `RunnerError`、`blueprintUpgradeInput`、`planProjectUpgrade`。
- [ ] **Step 5：`controller.ts`**：

```ts
  /** 預覽或確認升級到藍圖新版。 */
  @Post('sessions/:id/blueprint/upgrade') upgradeProject(@Param('id') id: string, @Body() body: unknown) {
    return this.workspace.upgradeProject({ id, value: body });
  }
```

- [ ] **Step 6：測試（`tests/project-service.test.ts`）**。`publishedSample` 改為同時回傳範本資料夾 `root`；新增 `publishNext({ context, templateId, root, version, mutate })`：修改 `root` 內 `architecture.blueprint.json` 與 `.studio/conventions.json` 的 `version`，套用 `mutate`（例如修改 `ui-component/recipe.json` 的 `description`），再 `readBlueprintDraft` + `publishBlueprint`。`mockRunner` 未指定 handler 時 `runner/projectUpgrade` 轉給真實的 `runUpgrade({ workspace: temp, value })`。
  1. 預覽：用 handler 捕捉 params：`sessionId` 正確；`files` 全部是 `.studio/conventions.json` 或 `.studio/recipes/**`；不含 `{{projectName}}`；`conventions.json` 的 `version` 是目標版本、含所選能力的 `guidelines`；回傳含 `digest`、`addedCapabilities`、`removedCapabilities`；預覽期間 `lockState` 為未加鎖，且 `pending: 1` 時仍可預覽。
  2. 版本：目標等於或低於快照 → 400「只能升級到比目前更新的藍圖版本」且沒有呼叫 runner；不存在的版本 → 404；`version` 格式錯、`digest` 格式錯、多餘欄位 → 400；沒有鎖定藍圖的聊天 → 400。
  3. 套用成功（handler 回 `{ report: { applied: true, errors: [] }, digest }`）：handler 執行時 `lockState` 為加鎖；`session.update` 以 `{ selection }` 呼叫，`selection.blueprint` 為 `{ name: 'demo-portal', version: 目標, digest: 目標發布 digest }`、`capabilities` 正確；有 `refresh` 事件（訂閱 `service.events`）；鎖已釋放。
  4. 有排隊／執行中任務或最新任務被取消 → 409「請在任務停止後再升級藍圖」，沒有呼叫 runner，鎖釋放。
  5. runner 丟 `SafeError('升級清單已變更，請重新預覽', 'stale-digest')` → 409；一般 `SafeError` → 400 帶原訊息；鎖都釋放。
  6. runner 回 `applied: false` → 沒有呼叫 `session.update`。
  7. `session.update` 拋錯 → 400「專案已升級，但無法更新聊天的藍圖紀錄…」，仍有 `refresh` 事件，鎖釋放。
  8. 真實串接：以 `createSession` 建案（v1，同既有建案測試）→ `publishNext` 發布 `2.1.0` → 預覽（真實 runner）的 `files` 含 `.studio/conventions.json` 與 `.studio/recipes/ui-component/recipe.json` → 以其 `digest` 套用 → `report.applied === true`、`report.check.ok === true`、專案 `conventions.json` 的 `version` 為 `2.1.0`、`session.update` 收到新快照；之後以更新後的快照再預覽 `2.1.0` → 400。
- [ ] **Step 7：`tests/runner-rpc.test.ts`**：`longMethods` 加 `{ method: 'runner/projectUpgrade', atLeastSeconds: 300 }`（註解：預覽 120 + 套用 180）；傳輸層分流測試涵蓋它；逾時訊息含「請稍後執行架構驗收確認專案狀態」。
- [ ] **Step 8**：驗證指令全過。另以 Node 20 確認 API 可載入：`DB_PASSWORD=test ADMIN_PASSWORD=test-password SESSION_SECRET=$(printf 's%.0s' {1..32}) RUNNER_SECRET=$(printf 'r%.0s' {1..32}) node --import tsx --input-type=module -e "await import('./apps/api/src/workspace.service.ts'); await import('./apps/api/src/controller.ts')"` 沒有錯誤，且 `node --import tsx --test tests/runner-rpc.test.ts` 在 Node 20 通過（其他會執行 studio.mjs 的測試需要 Node 24，不在此列）。
- [ ] commit「API 新增藍圖升級預覽與套用，成功後更新聊天的藍圖快照」。

---

## Task 10：前端「升級到藍圖新版」

**檔案**：`apps/web/src/components/api.ts`、新增 `upgradeView.ts`、修改 `ProjectBlueprint.tsx`；測試新增 `tests/upgrade-view.test.ts`。

- [ ] **Step 1：`api.ts` 型別**（每個欄位繁中 JSDoc）：`UpgradeFileChange`、`UpgradeReport`（同 Task 6，`check: CheckReport | null`、`errors: ConfigIssue[]`、`sync: Array<{ target: string; path: string; status: 'create' | 'update' | 'unchanged' | 'manual' | 'skipped'; reason?: string }>`、`rules.preserved.exceptions[].rule: RuleId`）、`UpgradeResult { report: UpgradeReport; digest: string; addedCapabilities: string[]; removedCapabilities: string[] }`。
- [ ] **Step 2：`upgradeView.ts`**（純邏輯，不連線）：

```ts
/** @file 藍圖升級畫面的純邏輯：可升級的版本、檔案分組、能否確認與規則欄位名稱；不連線，實際檢查由 studio 執行。 */
import type { UpgradeFileChange, UpgradeReport, UpgradeResult } from './api';

/** 規範欄位的中文名稱；未列出的欄位顯示原名。 */
export const ruleFieldLabels: Record<string, string> = {
  schemaVersion: '格式版本', name: '規範名稱', version: '版本', description: '說明', layers: '分層', boundaries: '依賴邊界',
  required: '必要項目', naming: '命名', headers: '檔頭', content: '禁止寫法', fixed: '固定檔', commands: '檢查指令',
  adapters: '選配檢查', sync: 'AI 規則同步', guidelines: '開發準則',
};
/** 檔案種類的中文名稱。 */
export const fileKindLabels: Record<UpgradeFileChange['kind'], string> = { studio: 'studio 工具', conventions: '規範', recipe: '功能範本', lock: '規範鎖定', sync: 'AI 規則同步' };

/** 比較 X.Y.Z 版本。 @returns 負數、0、正數。 */
export function compareVersions(left: string, right: string): number
/** 比目前版本新的已發布版本，由新到舊。 @param input 版本清單（尚未載入時為 undefined）與目前版本。 */
export function upgradeTargets({ versions, current }: { versions: Array<{ version: string }> | undefined; current: string }): string[]
/** 依動作分組，保留原順序。 */
export function groupFileChanges(files: UpgradeFileChange[]): Record<UpgradeFileChange['action'], UpgradeFileChange[]>
/** 只有已預覽、沒有錯誤且尚未寫入時可以確認。 */
export function canConfirmUpgrade(result: UpgradeResult | null): boolean
/** 規則欄位變更的顯示文字，例如「命名、檔頭」；沒有變更時為空字串。 */
export function describeRuleChanges(changed: string[]): string
/** 需要手動處理的 AI 規則同步項目。 */
export function manualSyncTargets(report: UpgradeReport): Array<{ path: string; reason: string }>
```

- [ ] **Step 3：`tests/upgrade-view.test.ts`**（先寫）：`compareVersions` 數字比較（`2.10.0 > 2.9.0`）；`upgradeTargets` 只留較新的、由新到舊、`undefined` 回 `[]`、目前版本不列；`groupFileChanges` 分組並保留順序；`canConfirmUpgrade`：`null`、有錯誤、已寫入為 false，其餘 true；`describeRuleChanges` 對應中文、未知欄位顯示原名、空陣列為空字串；`manualSyncTargets` 只回 `manual`（沒有 reason 時為空字串）。
- [ ] **Step 4：`ProjectBlueprint.tsx`**：
  - 新 state（各有繁中 JSDoc）：`upgradeTarget`（選擇的目標版本）、`upgradePlan: UpgradeResult | null`（待確認的預覽與其指紋）、`upgraded: UpgradeResult | null`（已套用的結果）。
  - `const targets = upgradeTargets({ versions, current: version });`
  - `run` 新增 `'upgrade-preview' | 'upgrade-apply'`：預覽 → `setUpgraded(null); setUpgradePlan(await api<UpgradeResult>(base + '/upgrade', { method: 'POST', body: JSON.stringify({ version: upgradeTarget }) }))`；套用 → body 帶 `digest: upgradePlan.digest`，結果 `report.applied` 為 true 時 `setUpgradePlan(null); setUpgraded(result); setUpgradeTarget(''); setAudit(null); setPlan(null); setApplied(null); setComparison(null); setMessage(\`已升級到 ${result.report.to?.version ?? upgradeTarget}。\`); onFilesChanged();`，否則 `setUpgradePlan(result)`（顯示錯誤）。
  - 區塊（`{targets.length > 0 && <fieldset className="capability-group"><legend>升級到藍圖新版</legend>…}`，放在「比較藍圖版本」之前）：
    - 說明：「只更新 .studio 的規範、功能範本與 studio 工具，並重新產生 AI 規則文件與提交檢查；不會修改業務程式。建議先提交目前的變更。」
    - `<label>目標版本<select …>`（第一項「選擇版本」），`onChange` 時 `setUpgradeTarget`、`setUpgradePlan(null)`、`setUpgraded(null)`。
    - 「預覽升級」按鈕：`disabled={busy || !upgradeTarget}`。
    - `UpgradeSummary` 子元件（同檔，props JSDoc）：版本列「{from.version} → {to.version}，studio {studio.from ?? '未知'} → {studio.to}」；能力增減；檔案依 `groupFileChanges` 分三個清單（`aria-label` 為「將新增的檔案」等）並顯示 `fileKindLabels`；`describeRuleChanges` 或「規則欄位沒有變更」；開發準則來源；保留的專案設定（例外逐筆 `<code>{path}</code> {rule}（核准：{approvedBy}）`，標題「保留的專案設定（請確認仍需保留）」）；補上的變數；`manualSyncTargets`；`ignored`；`notes`；`errors` 以 `<div role="alert" className="form-error form-error-multiline">` 逐項 `<code>{path}</code> {message}`。
    - 「確認升級」：`className="primary-button"`、`disabled={busy || !canConfirmUpgrade(upgradePlan)}`。
    - 套用後顯示 `UpgradeSummary`（`upgraded`）與 `upgraded.report.check ? <CheckSummary report={…} /> : <p>已升級，請重新執行架構驗收確認結果。</p>`。
  - 檔頭補「升級到藍圖新版」；所有文字繁體中文，按鈕與清單有可讀名稱。
- [ ] **Step 5**：驗證指令全過（`npm run check -w apps/web`、`npm run build -w apps/web` 包含在根指令內）。
- [ ] commit「前端新增升級到藍圖新版：預覽變更清單、保留設定與確認套用」。

---

## Task 11：README 與整合測試

**檔案**：`README.md`、`tests/integration.mjs`。

- [ ] **Step 1：README**「架構藍圖與驗收」：
  - 步驟清單第 4 點加入「升級到藍圖新版」。
  - 新增 `#### 升級到藍圖新版`（放在「試建、建案與驗收流程」之後）：
    - CLI：`node <新版>/studio.mjs upgrade --from <範本資料夾> [--yes] [--json] [--allow-downgrade]`，以新版 studio.mjs 執行、它會成為專案的 `.studio/studio.mjs`；預覽、結束碼 0／1／2。
    - 更新與保留：表格（同設計文件第 2 節），強調 `exceptions`、`ignore` 保留、`variables` 補上新鍵、`guidelines` 來源非空才取代、AI 規則文件與 hooks 重新產生、lock 重新產生（固定檔沿用舊雜湊）。
    - 拒絕條件：未核准、版本閘門（含相同版本規則）、名稱不同、來源不合法、符號連結與大小限制。
    - Studio：對話框選擇較新的版本 → 預覽 → 確認；只能升級不能降版；studio.mjs 更新為 runner 映像的版本；成功後聊天的藍圖版本隨之更新；資料庫更新失敗時重新整理後再升級一次即可（不會重複寫入）。
    - 限制：不遷移或合併業務程式；除保留欄位外不做三方合併；固定檔內容不隨新版更新；保留的例外可能是 Codex 自行 lock 後加入的，請在預覽時審查；升級一次跨多版時直接套用目標版本；建議升級前先 commit，升級後以 `git diff` 審查。
  - 「已知限制與安全邊界」加一點：升級會以來源取代規則與範本，但保留的設定仍需人工審查；Studio 的升級只接受 runner 自建暫存資料夾為來源，不接受降版。
  - 「版本比較」說明末尾加「需要套用新版規範時改用『升級到藍圖新版』」。
- [ ] **Step 2：`tests/integration.mjs`**（在藍圖段落 `console.log('PASS：藍圖預覽…')` 之後）。`import` 加入 `cp`：

```js
 const upgradeSource=resolve('.runtime/integration/blueprint-upgrade-'+randomBytes(4).toString('hex'));
 await cp(blueprintSource,upgradeSource,{recursive:true});
 const upgradeTemplate=await json('/templates',{method:'POST',body:{name:'藍圖升級測試',path:upgradeSource}});
 const upgradeBase=`/templates/${upgradeTemplate.id}/blueprints`;
 const firstDraft=await json(upgradeBase+'/draft');
 await json(upgradeBase,{method:'POST',body:{digest:firstDraft.digest}});
 const upgradeSetup={version:firstDraft.version,name:'upgrade-portal',selected:['public-site']};
 const upgradePlan=await json(upgradeBase+'/plan',{method:'POST',body:upgradeSetup});
 const upgradeSession=await json('/sessions',{method:'POST',body:{...sessionBody,templateId:upgradeTemplate.id,capabilities:upgradeSetup.selected,blueprint:{version:upgradeSetup.version,name:upgradeSetup.name,digest:upgradePlan.digest}}});
 const upgradeProject=`/sessions/${upgradeSession.id}/blueprint`;
 // 發布 v2：提高版本並修改規範說明與一個功能範本的說明
 const bump=async(path,change)=>{const file=resolve(upgradeSource,path);await writeFile(file,JSON.stringify(change(JSON.parse(await readFile(file,'utf8'))),null,2)+'\n');};
 await bump('architecture.blueprint.json',value=>({...value,version:'2.1.0'}));
 await bump('.studio/conventions.json',value=>({...value,version:'2.1.0',description:value.description+'（2.1.0）'}));
 await bump('.studio/recipes/ui-component/recipe.json',value=>({...value,description:value.description+'（新版）'}));
 const secondDraft=await json(upgradeBase+'/draft');
 await json(upgradeBase,{method:'POST',body:{digest:secondDraft.digest}});
 const upgradePreview=await json(upgradeProject+'/upgrade',{method:'POST',body:{version:'2.1.0'}});
 const changed=upgradePreview.report.files.map(file=>file.path);
 for(const path of ['.studio/conventions.json','.studio/recipes/ui-component/recipe.json','.studio/lock.json','AGENTS.md'])assert.ok(changed.includes(path),`升級預覽應包含 ${path}：${JSON.stringify(changed)}`);
 assert.equal(upgradePreview.report.applied,false);
 assert.equal((await request(upgradeProject+'/upgrade',{method:'POST',body:{version:'2.1.0',digest:'0'.repeat(64)}})).status,409);
 const upgradeApplied=await json(upgradeProject+'/upgrade',{method:'POST',body:{version:'2.1.0',digest:upgradePreview.digest}});
 assert.equal(upgradeApplied.report.applied,true);
 assert.equal(upgradeApplied.report.check.ok,true);
 assert.equal((await json(`/sessions/${upgradeSession.id}`)).session.selection.blueprint.version,'2.1.0');
 assert.equal((await json(upgradeProject+'/audit')).ok,true);
 assert.equal((await request(upgradeProject+'/upgrade',{method:'POST',body:{version:'2.1.0'}})).status,400,'已是目標版本，不能再升級');
 console.log('PASS：藍圖升級預覽、過期指紋、套用、快照更新與驗收');
```

  （若 `json` 對 201 也視為成功則不需調整；`.runtime/` 已在 `.gitignore`。）
- [ ] **Step 3**：驗證指令全過；`npm run build && npm run test:prepare && npm run test:integration` 全部 PASS（需要 MariaDB；環境不允許時在報告中明講「未執行整合測試」與原因）。
- [ ] commit「README 說明升級到藍圖新版，整合測試涵蓋發布新版後升級」。

---

## Task 12：端到端驗證

不寫新功能，只驗證與修正（修正各自 commit，訊息說明原因）：

- [ ] **Step 1**：Node 24 下 `npm run check`、`npm run build`、`npm test`（全部），記錄測試數量與結果。
- [ ] **Step 2**：Node 20 載入檢查：重複 Task 9 Step 8 的兩個指令（以 Node 20 執行），並以使用者的開發啟動方式 `npm run dev:api`、`npm run dev:runner` 在 Node 20 啟動後確認沒有載入錯誤（runner 執行 studio.mjs 需要 Node 24，`process.execPath` 為 Node 20 時升級會回報版本不足，這是既有限制，記錄即可）。
- [ ] **Step 3**：`npm run test:prepare && npm run test:integration`，記錄每個 PASS 行。
- [ ] **Step 4：腳本化煙霧測試**（腳本放在 scratchpad，不放進專案），用 `packages/studio-kit/dist/studio.mjs` 與 runner 函式：
  1. 把 `blueprints/astro-nestjs` 複製到暫存資料夾作為 v1，依 manifest 的 `files` 與 `modules.public-site.files` 讀檔，以 `createProject` 建案；`checkProject` 為 ok。
  2. 複製一份作為 v2：版本改為 `2.1.0`、`conventions.json` 加一條不影響既有程式的 `content` 規則、`api-module/recipe.json` 的 `next` 加一行、新增一個 recipe（例如複製 `ui-component` 為 `ui-panel` 並改 id）。
  3. CLI：在專案內 `node <dist>/studio.mjs upgrade --from <v2>` 預覽，貼出輸出；`--yes` 套用，貼出輸出；`node .studio/studio.mjs check` 結束碼 0；`new --list` 列出 `ui-panel`。
  4. `git add -A && git commit -m x`（pre-commit 通過）；新增違規檔案後 commit 被擋。
  5. 再執行一次 `upgrade --from <v2> --yes`：輸出「已是最新」、`git status` 沒有變更。
  6. 另建一個 v1 專案，改用 runner 的 `runUpgrade` 預覽與套用（帶指紋），確認 `report.check.ok` 與暫存資料夾已刪除。
- [ ] **Step 5：UI 驗證**（環境允許啟動 API／web／runner 時）：在「架構藍圖」對話框執行升級預覽（含保留設定與錯誤顯示）、確認套用、標題版本更新、驗收通過；無法啟動時明講未驗證。
- [ ] **Step 6**：最終報告列出：已知限制（不遷移業務程式、固定檔內容不更新、保留例外需審查、跨多版直接套用）、與設計文件「與原設計的差異」逐項對照的實作狀態、未驗證項目。

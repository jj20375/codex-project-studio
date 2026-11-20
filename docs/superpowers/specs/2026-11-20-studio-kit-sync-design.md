# studio-kit 子專案 3：`studio sync`、AI 規則文件與自動檢查設計

## 背景與目標

子專案 1、2 已提供 `studio check`、`studio lock`、`studio new`。目前 AI 要知道規範，只能靠人手寫在 AGENTS.md／CLAUDE.md 的文字，容易和 `conventions.json` 脫節；檢查也要 AI 自己記得執行。

本子專案讓規範只寫一次：`studio sync` 依 `.studio/conventions.json` 與範本產生 AI 規則文件與自動檢查設定，`studio check` 能偵測這些內容是否過期。

已確認的需求：

1. AGENTS.md／CLAUDE.md 採「管理區塊」：只改寫 `<!-- studio:begin … -->` 到 `<!-- studio:end -->` 之間，區塊外的手寫內容不動。
2. 產生：AGENTS.md 區塊（Codex 讀取）、CLAUDE.md 區塊（以 `@AGENTS.md` 引用同一份規則）、Claude Code hook、git pre-commit hook。
3. 不產生 CI 設定。
4. 沿用 `new` 的模式：預設只列出變更，加 `--yes` 才寫入。

**完成條件**：在規範宣告 `sync` 的專案執行 `node .studio/studio.mjs sync --yes` 後，AGENTS.md、CLAUDE.md、`.claude/settings.json`、`.studio/hooks/pre-commit`、`core.hooksPath` 都設定完成；再執行一次顯示全部「已是最新」；之後修改規範並重新 lock，`studio check` 會回報 `sync` 過期；Claude Code 編輯違規檔案時 hook 以結束碼 2 回饋問題。

## 1. 產生的內容

### 啟用方式

`conventions.json` 新增選填欄位 `sync`。**沒有這個欄位時 sync 不產生任何內容、`check` 也不做過期偵測**，因此子專案 1、2 的既有專案不受影響。宣告 `"sync": {}` 即啟用四項，可個別關閉：

```json
"sync": { "agents": true, "claude": true, "claudeHooks": true, "gitHook": true }
```

四個欄位皆為 boolean，預設 `true`。

### (a) AGENTS.md 管理區塊

```markdown
<!-- studio:begin 由 studio sync 產生，請勿手動修改；要調整請改 .studio/conventions.json 後執行 studio sync -->
## 專案規範（aspnet-api 1.0.0）

…（各段）
<!-- studio:end -->
```

各段依下列順序，只在規範有對應內容時輸出；同一份輸入的輸出逐字相同（依規範中的陣列順序與物件鍵順序）：

| 段落 | 內容 |
|---|---|
| `### 開發流程` | 固定三條：新增功能前先 `node .studio/studio.mjs new --list`（沒有範本時省略此條）；修改後執行 `node .studio/studio.mjs check`，結束碼 0 才算完成；不可修改 `.studio/` 內的檔案，規範需調整時告知負責人 |
| `### 說明` | `description`（有時） |
| `### 分層` | 每層一行 `- {層名}（{include 以「、」連接}）：{description}`；有 `boundaries.from` 為此層時，下一層縮排列出 `  - 不可引用 {forbid 以「、」連接}：{message}` |
| `### 命名` | 每條 `- {include}{target 為 directory 時加「（資料夾）」}：{message ?? 預設說明}`，預設說明為 `須使用 {style}` 與／或 `須符合 /{pattern}/` |
| `### 檔頭` | 每條 `- {include}：{message}` |
| `### 禁止寫法` | 每條 `- {include}：{message}` |
| `### 必要檔案與資料夾` | `required.files` 與 `required.directories`（資料夾加 `/`） |
| `### 固定檔（不可修改）` | `fixed` |
| `### 可用範本` | 每個可載入的範本 `- {id}：{name}`，下一層列出參數用法，格式同 `new --list` |
| `### 檢查指令` | 每個 command `- {name}：{run}` |

規範中的文字原樣輸出；含換行的文字以空白取代換行，避免破壞清單格式。

### (b) CLAUDE.md 管理區塊

```markdown
<!-- studio:begin 由 studio sync 產生，請勿手動修改；要調整請改 .studio/conventions.json 後執行 studio sync -->
@AGENTS.md

- 編輯檔案後與結束回合前，studio 會自動檢查規範；被擋下時請依回報的問題修正後再繼續。
<!-- studio:end -->
```

`claudeHooks` 關閉時省略第二行說明。

### (c) Claude Code hook（`.claude/settings.json`）

sync 管理的項目：

```json
{
  "hooks": {
    "PostToolUse": [
      { "matcher": "Edit|Write|MultiEdit", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.studio/studio.mjs\" hook claude-post-edit" }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.studio/studio.mjs\" hook claude-stop" }] }
    ]
  }
}
```

- 「sync 管理的項目」：`hooks.PostToolUse`／`hooks.Stop` 陣列中，其 `hooks` 內任一指令包含 `.studio/studio.mjs" hook ` 或 `.studio/studio.mjs hook ` 的項目。
- 合併：移除既有的 sync 管理項目，再把上面兩項附加到對應陣列尾端；其他事件、其他項目、其他頂層設定與鍵順序都保留。輸出為 2 空白縮排 JSON 加結尾換行。
- 檔案不存在時新建，內容只有上面的 `hooks`。

### (d) git pre-commit

`.studio/hooks/pre-commit`（權限 755）：

```sh
#!/bin/sh
# 由 studio sync 產生，請勿手動修改；commit 前檢查暫存區中的檔案是否符合規範。
exec node .studio/studio.mjs check --staged
```

並設定 `git config core.hooksPath .studio/hooks`，讓 hook 隨 repo 版本控管。

### (e) 過期偵測（`sync` 規則）

`RuleId` 新增 `sync`，輸出順序在 `lock` 之後。規範有 `sync` 欄位時，引擎以純函式算出各已啟用目標的應有內容並比對：

| 目標 | 過期條件 | 問題路徑與訊息 |
|---|---|---|
| AGENTS.md／CLAUDE.md | 檔案不存在、沒有唯一一組標記、區塊內容與應有內容不同 | 檔名；「studio 規範區塊已過期，請執行 studio sync」 |
| `.claude/settings.json` | 不存在、JSON 無法解析、sync 管理項目與應有項目不同 | `.claude/settings.json`；「studio 的 Claude Code hook 設定已過期，請執行 studio sync」 |
| `.studio/hooks/pre-commit` | 不存在或內容不同 | `.studio/hooks/pre-commit`；「pre-commit hook 已過期，請執行 studio sync」 |

- 比較時 CRLF 視為 LF。
- `core.hooksPath` 需要呼叫 git，不在 `check` 內檢查，只由 `sync` 處理。
- 完整檢查與 `--changed`／`--staged` 都會執行這條規則；可用例外核准。

## 2. 指令與流程

```bash
node .studio/studio.mjs sync           # 預覽
node .studio/studio.mjs sync --yes     # 寫入
node .studio/studio.mjs sync --json
```

### sync 步驟

1. **確認核准**：與 `new` 相同；規範／範本與 lock 不符、lock 不存在或格式錯誤，結束碼 2。
2. **規範沒有 `sync` 欄位**：輸出「規範未設定 sync，未產生任何內容」，結束碼 0。
3. **計算每個已啟用目標的狀態**（`新增`、`更新`、`已是最新`、`需要手動處理`）：
   - AGENTS.md／CLAUDE.md：不存在 → 新增（內容為區塊加結尾換行）；唯一一組標記 → 替換標記之間（含標記行本身）；沒有標記 → 區塊加一個空行插在檔案開頭；只有 begin 或只有 end、或多組 → 手動（附原因）。沿用目標檔既有換行。
   - `.claude/settings.json`：見 1(c)；JSON 無法解析或根不是物件 → 手動。
   - `.studio/hooks/pre-commit`：不存在 → 新增；內容不同 → 更新。
   - `core.hooksPath`：不是 git repo → 略過並註明；專案根目錄不是 repo 頂層 → 手動；未設定 → 將設定；已是 `.studio/hooks` → 已是最新；其他值 → 手動，說明需在既有 hook 加入 `node .studio/studio.mjs check --staged`。
4. **未加 `--yes`**：輸出清單，結束碼 0。
5. **加 `--yes`**：檔案以子專案 2 的 `applyPlan` 寫入（新增與修改、寫入前比對、失敗還原）；寫入後把 pre-commit 設為 755；最後執行 `git config core.hooksPath .studio/hooks`。git 設定失敗時結束碼 2，訊息說明檔案已寫入。

### 結束碼

| 結束碼 | 意義 |
|---|---|
| 0 | 預覽、已寫入或已是最新（有「需要手動處理」時仍為 0 並列出；之後 `check` 的過期偵測會持續提醒） |
| 2 | 未核准或設定錯誤、參數錯誤、寫入失敗已還原、git 設定失敗 |

### JSON 輸出

```ts
interface SyncReport {
  enabled: boolean;                       // 規範是否宣告 sync
  targets: Array<{
    target: 'agents' | 'claude' | 'claudeHooks' | 'gitHook' | 'hooksPath';
    path: string;                         // hooksPath 為 'git config core.hooksPath'
    status: 'create' | 'update' | 'unchanged' | 'manual' | 'skipped';
    reason?: string;                      // manual／skipped 時
  }>;
  applied: boolean;
  errors: Array<{ path: string; message: string }>;
}
```

### `studio hook` 子指令

Claude Code 以 stdin 傳入 JSON；hook 以結束碼與 stderr 回饋。

| 子指令 | 輸入（zod 驗證，只取需要的欄位） | 行為 |
|---|---|---|
| `hook claude-post-edit` | `{ cwd?: string, tool_input?: { file_path?: string } }` | 由 `cwd`（無則程序目前目錄）找專案根目錄；`file_path` 換成專案相對路徑。沒有路徑、在專案外、在 `.studio/` 內、或找不到規範 → 結束碼 0。否則以 `changed: [該檔]`、不執行外部指令執行引擎，只取 `path` 等於該檔且未核准的問題；有問題時 stderr 輸出精簡清單（`{規則}  {路徑}:{行}  {訊息}`，最多 20 筆），結束碼 2 |
| `hook claude-stop` | `{ cwd?: string, stop_hook_active?: boolean }` | `stop_hook_active` 為 true → 結束碼 0（避免無限迴圈）。否則有 git 時以 `--changed` 範圍檢查並執行標記 `changed` 的外部指令；沒有 git 時完整檢查但不執行外部指令。不通過時 stderr 輸出 `formatText` 的報告（無色碼），結束碼 2 |

- stdin 不是合法 JSON、工具內部例外 → stderr 一行說明，結束碼 1（Claude Code 不擋 AI，只顯示給使用者）。
- 規範或 lock 設定錯誤 → 結束碼 2，回饋設定錯誤（AI 應告知使用者）。

### `check --staged`

- 變動清單改為 `git diff --cached --name-only --relative -z --diff-filter=d`；沒有 git 時結束碼 2；`--staged` 與 `--changed` 不可同時使用。
- 其他行為同 `--changed`（`mode` 為 `changed`），外部指令只執行標記 `changed` 的項目。
- 已知限制（寫入說明文字）：檢查的是工作目錄中的檔案內容，不是暫存區版本。

## 3. 程式結構

| 檔案 | 責任 |
|---|---|
| `validation.ts`（擴充） | `conventions.sync`、`RuleId` 加 `sync`、`claudeHookInputSchema` |
| `agents-doc.ts` | `renderAgentsBlock`、`renderClaudeBlock`（純函式） |
| `managed-block.ts` | `blockBegin`／`blockEnd` 標記、`applyManagedBlock`、`blockIsCurrent` |
| `claude-settings.ts` | `studioHookEntries`、`mergeClaudeSettings`、`claudeSettingsIsCurrent` |
| `git-hook.ts` | `preCommitPath`、`preCommitScript`、`studioHooksPath` |
| `sync.ts` | `planSync`（各目標狀態與 `applyPlan` 用的 create／edits）、`syncFindings`（給引擎） |
| `engine.ts`（擴充） | `sync` 規則；依範本資料夾分組後以 `loadRecipe` 載入可用範本 |
| `files.ts`（擴充） | `stagedFiles` |
| `sync-report.ts` | `SyncReport`、文字輸出、結束碼 |
| `new-command.ts` | 自 `cli.ts` 搬出的 `new` 流程（行為不變） |
| `sync-command.ts` | sync 流程與 git 設定 |
| `hook-command.ts` | 兩個 hook 子指令 |
| `cli.ts`（縮減） | 參數解析與分派、`check --staged`、說明文字 |

## 4. 測試

| 測試檔 | 範圍 |
|---|---|
| `tests/studio-kit-agents-doc.test.ts` | 各段只在有內容時出現、分層與限制、範本參數、輸出固定、換行處理 |
| `tests/studio-kit-managed-block.test.ts` | 新建、替換、插在開頭、已是最新、不成對或多組標記、CRLF |
| `tests/studio-kit-claude-settings.test.ts` | 新建、保留其他設定與使用者 hook、替換舊 sync 項目、無法解析、重複執行冪等 |
| `tests/studio-kit-sync.test.ts` | `planSync` 各狀態、開關、沒有 `sync` 欄位、`syncFindings` |
| `tests/studio-kit-sync-cli.test.ts` | 打包後執行：預覽不寫入、`--yes` 寫入、第二次全部已是最新、暫存 git repo 設定 `core.hooksPath`、既有 hooksPath 改手動、未核准拒絕、改規範重新 lock 後 `check` 回報 `sync` |
| `tests/studio-kit-hook-cli.test.ts` | stdin JSON：違規檔案回 2、合規回 0、專案外或 `.studio` 內回 0、`stop_hook_active` 回 0、Stop 發現問題回 2、無效 JSON 回 1；`check --staged` 只檢查暫存區檔案 |
| `tests/studio-kit-fixtures.test.ts`（擴充） | 在 NestJS 與 ASP.NET 範例的暫存副本中，於 `conventions.json` 加入 `"sync": {}`，`lock` 後 `sync --yes`，`check` 通過（範例檔案本身不加 `sync`，既有範例測試不受影響） |

既有 `new` 相關測試全數保留，確認搬移後行為不變。修改後須通過根目錄 `npm run check`、`npm run build`、`npm test`。

## 不在本子專案範圍

- CI 設定。
- Cursor、Copilot 等其他 AI 工具的規則檔。
- Studio 建案時自動執行 sync（子專案 4）。
- 範本或規範升級（子專案 5）。

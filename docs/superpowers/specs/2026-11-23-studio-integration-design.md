# 子專案 4：Studio 整合 studio-kit 設計

## 背景與目標

子專案 1～3 已讓每個專案帶著自己的 `.studio/`：`studio check`（檢查）、`studio new`（功能骨架）、`studio sync`（AI 規則文件與 hooks）。但 Studio 網站本身仍有一套獨立的舊機制：藍圖 manifest 內的 `rules`／`generators`、`apps/api/src/blueprint-audit.ts`、`ui-duplication.ts`、`architecture.lock.json`。兩套規則並存會互相脫節。

本子專案讓 Studio 只負責「發布藍圖、建立專案、呼叫專案的 studio-kit」，不再有自己的規則邏輯。

已確認的決定：

1. **整合方式 A**：由 runner 執行 studio.mjs（API 不引用 studio-kit 程式碼）。
2. **不保留相容**：舊格式藍圖、舊版 API 欄位、舊檢查程式直接移除；既有舊藍圖專案不遷移。
3. **能力條文寫進規範並同步**：`conventions.json` 新增 `guidelines`，由 `studio sync` 寫進 AGENTS.md 的「開發準則」段落，不再另放 `architecture.lock.json`，也不再注入每次任務的提示。

**完成條件**：

- `blueprints/astro-nestjs` 以新格式發布後，在 Studio 建立專案：專案內有 `.studio/`（conventions、lock、recipes、studio.mjs、hooks）、AGENTS.md 與 CLAUDE.md 管理區塊（含開發準則）、`.claude/settings.json`；`node .studio/studio.mjs check` 結束碼為 0。
- Studio 的「架構驗收」顯示 `check --json` 的結果；竄改受規範保護的檔案後驗收會抓到。
- Studio 的「新增功能骨架」列出專案 recipes、依其參數產生表單，預覽後確認寫入，寫入後驗收仍通過。
- `npm run check`、`npm run build`、`npm test` 全過；舊的 blueprint-audit、ui-duplication、generators 程式與測試已刪除。

## 1. studio-kit 補強

### (a) `guidelines` 欄位

`conventions.json` 新增選填欄位，預設空陣列：

```json
"guidelines": [
  { "id": "naming-zh", "name": "繁體中文與檔案命名", "rules": ["…"], "verification": ["…"] }
]
```

- `id`：小寫 kebab-case；`name` ≤ 80 字；`rules` 每項 ≤ 600 字、最多 20 項；`verification` 每項 ≤ 240 字、最多 10 項；`guidelines` 最多 32 筆。
- `schemaVersion` 維持 1（新欄位有預設值，舊規範仍有效）。
- `studio sync` 的 AGENTS.md 管理區塊在「說明」之後新增 `### 開發準則` 段落（沒有 guidelines 時整段省略）：

```markdown
### 開發準則
- 繁體中文與檔案命名
  - 介面文字、註解…使用繁體中文
  - 驗證：抽查新增檔案的命名與範本同類檔案一致
```

- 文字原樣輸出、換行收成空白，與其他段落一致；`check` 的 sync 過期偵測自動涵蓋（因為它比對 sync 產生的內容）。

### (b) 受信任的 TypeScript 載入

`typeScriptLoader` 目前從**專案**的 `node_modules` 載入 `typescript`。runner 在沙盒外執行 studio.mjs，專案資料夾卻是 Codex 可寫入的位置：若 Codex 放入假的 `node_modules/typescript`，就能在 runner 內執行任意程式碼。

新增環境變數 `STUDIO_TRUSTED_TYPESCRIPT_DIR`（絕對路徑，一個含 `node_modules/typescript` 的資料夾）。有設定時 `typeScriptLoader` **只**從該位置載入，不再查專案；沒設定時行為不變（開發者在自己機器執行）。runner 一律設定此變數，指向 runner 映像自己的依賴。

### (c) 不需要新增子指令

建案、驗收、功能骨架所需的能力，現有 `lock`、`sync --yes`、`check --json --no-commands`、`new --list --json`、`new … --json [--yes]` 已足夠。

## 2. 新藍圖格式

範本資料夾 = 骨架檔案 + `.studio/conventions.json` + `.studio/recipes/**` + `architecture.blueprint.json`。

### `architecture.blueprint.json`

縮成三項：

```json
{ "version": "2.0.0", "files": ["…"], "modules": { "public-site": { "version": "1.0.0", "files": ["…"] } } }
```

- 移除 `generators`、`rules`、`exceptions`（例外改在 conventions.json 的 `exceptions`，由負責人以 lock 核准）。
- `files` 必須列出 `.studio/conventions.json` 與每個 recipe 的所有檔案；這些與一般檔案走同一套路徑安全檢查（`.studio/` 本身合法，`.git` 等保留名稱仍禁止）。
- **不可列** `.studio/lock.json`、`.studio/studio.mjs`、`.studio/hooks/**`：這些由 Studio 在建案時產生。
- `conventions.json` 的 `version` 必須等於 manifest 的 `version`（單一版本來源，避免兩處不一致）。
- `AGENTS.md` 不再必填：AGENTS.md 管理區塊由 sync 產生；範本可提供區塊外的手寫內容，也可以完全不提供（sync 會建立）。

### 發布前試建

`GET templates/:id/blueprints/draft`（預覽）與發布前，API 把範本檔案（基礎骨架 + 所有 modules）送到 runner 的 `runner/verifyBlueprint`，在暫存資料夾走完建案的完整步驟（見第 3 節）後丟棄，結果回傳畫面：

- 通過：顯示檔案清單、recipes 清單、guidelines 注入前的規則摘要。
- 失敗：顯示 `check`／`lock`／`sync` 回報的設定錯誤，**不允許發布**。

藍圖作者因此在發布當下就知道 conventions 或 recipes 寫錯，而不是等到有人建專案。

### `blueprints/astro-nestjs` 改寫

- 舊 `rules` 逐項轉成 conventions：
  - `naming` → `naming`；`directories` → `required.directories`；`fixedFiles` → `fixed`；
  - `boundaries` → `layers` + `boundaries`；`duplication` → `adapters.tsx-duplicate-ui`；
  - `comments`、`style` → `headers`／`content`。可轉換的：`@file` 檔頭（headers）、`any`（content）、行尾空白（content）、檔案結尾換行與 tsconfig `strict: true`（headers 的 pattern 以不含 `m` 旗標比對整份檔案）。
  - **無法轉換、不再自動檢查的**：匯出宣告／介面欄位／`useState` 缺少 JSDoc、多參數函式未使用具名物件。studio-kit 沒有語法樹規則，這兩項改由 `semantic-comments`、`layering-contracts` 等 guidelines 要求 AI 遵守並在審查時人工確認；這是本子專案接受的檢查範圍縮減，須在完成報告中明講。
- 舊 `generators/api-module` → `.studio/recipes/api-module`；`app.module.ts` 加上插入標記。新增 `ui-component` recipe。
- 新增 `.gitattributes`：`.studio/hooks/* text eol=lf`（pre-commit 在 Windows 簽出時不能變成 CRLF）。
- `conventions.json` 宣告 `"sync": {}`（四個開關全開）。
- 刪除 `generators/` 資料夾與 `architecture.blueprint.json` 內的舊欄位。

## 3. 建案流程

```
使用者勾選能力 → API planProject
  1. 取藍圖快照，依勾選展開基礎骨架 + 已選 modules 的檔案，替換 {{projectName}}
  2. 讀 .studio/conventions.json，注入 guidelines（所選能力的 id/name/rules/verification），輸出格式化 JSON
  3. 產生預覽（檔案清單 + 指紋），使用者確認
→ API 呼叫 runner/createProject
  在 session 工作區的暫存資料夾 .blueprint-xxx：
  a. 寫入所有檔案（沿用 blueprint-writer 的路徑安全檢查）
  b. 複製映像內的 studio.mjs 到 .studio/studio.mjs
  c. git init --initial-branch=main（不 commit）
  d. studio lock
  e. studio sync --yes
  f. studio check --no-commands，結束碼必須為 0
  全部成功才 rename 為 project/；任何一步失敗整個暫存資料夾丟棄。
```

要點：

- 預覽指紋涵蓋「步驟 2 之後」的檔案內容，確認時重新展開並比對，沿用現有的 `Conflict` 行為。
- 能力條文來源是發布時凍結的 `published.items`，與現行一致。
- `selection.blueprint` 快照不再保存 `rules`（已在專案 AGENTS.md），只留 `name`、`version`、`digest`。舊聊天資料中多餘的欄位不影響讀取（不做遷移）。
- `runner/writeBlueprint` 的 `mode: 'project'` 由 `runner/createProject` 取代；舊的 `mode: 'feature'` 隨功能骨架改走 `runner/projectNew` 一併移除，`blueprint-writer.ts` 縮成純粹的「寫入檔案到暫存資料夾」。
- 本機開發用 `STUDIO_BIN` 指向 `packages/studio-kit/dist/studio.mjs`（沒有設定時預設指向 runner 映像內路徑 `/app/studio/studio.mjs`，找不到就明確報錯）。
- Docker：`dependencies` 與 `build` 階段加入 `packages/studio-kit`（package.json、source、build.mjs）；`build` 階段執行 studio-kit 的 build；`runner` 映像複製 `dist/studio.mjs` 到 `/app/studio/studio.mjs`，並確保 runner 依賴含 `typescript`（`STUDIO_TRUSTED_TYPESCRIPT_DIR=/app`）。

## 4. 驗收、功能骨架、版本比較

### 在 runner 執行 studio.mjs 的安全邊界

專案資料夾（含 `.git/config`、`node_modules`、`.studio/`）都是 Codex 可寫入的，而 runner 不在沙盒內，所以所有呼叫共用一個 `runStudio` 輔助函式：

| 風險 | 對策 |
|---|---|
| 執行專案內被改過的 studio.mjs | 一律執行映像內的 `STUDIO_BIN`，不使用 `<專案>/.studio/studio.mjs` |
| 專案內假的 `typescript` | 設定 `STUDIO_TRUSTED_TYPESCRIPT_DIR`（第 1(b) 節） |
| `.git/config` 設定 `core.fsmonitor` 等會執行指令的選項 | 環境變數強制 `GIT_CONFIG_COUNT`／`GIT_CONFIG_KEY_n`／`GIT_CONFIG_VALUE_n` 覆寫 `core.fsmonitor=false`，並設 `GIT_CONFIG_NOSYSTEM=1`、`GIT_CONFIG_GLOBAL=/dev/null`、`GIT_OPTIONAL_LOCKS=0`（環境設定優先於 repo 設定） |
| 專案自訂 commands 被執行 | 一律加 `--no-commands`（驗收只做靜態檢查，與現有行為一致） |
| 洩漏機密 | 子程序環境只保留 `PATH`、`LANG`、`HOME`（指向暫存資料夾）與上述變數，不傳 `RUNNER_SECRET`、Codex 憑證 |
| 卡住或輸出過大 | 逾時 60 秒（建案 120 秒）、`maxBuffer` 4 MB；超限視為失敗 |
| 規範被改 | studio-kit 本身的 lock 機制：`check`／`new` 在 conventions 或 recipes 與 lock 不符時拒絕，並回報給使用者 |

### 各功能

| 功能 | runner 方法 | 做法 |
|---|---|---|
| 驗收 | `runner/projectCheck` | `check --json --no-commands`；結束碼 0／1 都回報告，其他結束碼或無法解析的輸出回「無法完成驗收」（不洩漏路徑） |
| 功能清單 | `runner/projectRecipes` | `new --list --json`，回 `{ recipes, errors }`，畫面依 `params` 產生表單（string／enum／boolean） |
| 功能骨架 | `runner/projectNew` | 參數：`recipe`、`name`、`params`、可選 `digest`。無 `digest` 時執行 `new … --json` 預覽，回報告與其指紋（變更清單的 sha256）；有 `digest` 時先重新預覽並比對，相符才執行 `--yes`，不符回 Conflict |
| 版本比較 | （API 端） | 分別展開現行與目標版本（含 guidelines 注入），比對檔案內容與工作區現況；新增 conventions 差異摘要，標示規範是否更動；沿用「工作區已修改，需人工合併」 |

- 參數驗證：`recipe`、參數名須符合 identifier／slug；參數值為字串 ≤ 200 字或 boolean；API 先以 zod 驗證，runner 再驗證一次。
- 功能骨架寫入沿用現有的 `ticking` 與 `projectOperations` 互斥鎖，以及「有進行中的任務時不可操作」的檢查。
- API 路由調整：
  - `GET sessions/:id/blueprint/generators` → `GET sessions/:id/blueprint/recipes`
  - `POST sessions/:id/blueprint/features` 的 body 改為 `{ recipe, name, params, digest? }`
  - `GET …/audit`、`GET …/compare` 路徑不變，回傳格式改為新結構。

### 任務提示

`managedProjectInstructions` 精簡為固定三句，不再展開規則（規則已在 AGENTS.md）：

1. 骨架已建立於 `project/`，開始前先讀 `project/AGENTS.md`；
2. 修改後在 `project/` 執行 `node .studio/studio.mjs check`，結束碼 0 才算完成；
3. 新增功能先用 `node .studio/studio.mjs new --list` 查看可用範本。

並說明不得修改 `.studio/` 內的檔案。

## 5. 刪除與前端

**刪除**：

- `apps/api/src/blueprint-audit.ts`、`apps/api/src/ui-duplication.ts`、`tests/ui-duplication.test.ts`；
- `blueprints.ts` 的 `renderBlueprintFeature`、`checkBlueprintPaths` 中與 generators 相關部分；
- `blueprint-validation.ts` 的 `generators`、`rules`、`exceptions`、`blueprintLock`；
- `project-blueprints.ts` 的 `projectAudit` 內舊稽核邏輯（改呼叫 runner）；
- `blueprints/astro-nestjs/generators/`。

**前端**：

- `ProjectBlueprint.tsx`：驗收區塊改顯示 `CheckReport`（`findings`、`configErrors`、`skipped`、`notes`、`summary`）；功能區塊改為「選範本 → 依 `params` 產生欄位 → 預覽 → 確認」；版本比較顯示 conventions 是否更動。
- `BlueprintPublishing.tsx`：預覽加入試建結果與錯誤。
- `api.ts` 的型別同步更新。

## 6. 測試

重寫 `tests/blueprints.test.ts`，用實際建置的 `studio.mjs`（測試啟動時 build 一次）跑下列情境：

1. 草稿讀取與 manifest 驗證；`conventions.version` 與 manifest 不符、列出保留檔案（`.studio/lock.json` 等）會被拒絕。
2. 試建：故意壞掉的 conventions／recipe 會讓預覽失敗且不能發布。
3. 建案後：guidelines 已注入 conventions 與 AGENTS.md；`check` 結束碼 0；`.studio/studio.mjs`、hooks、`.claude/settings.json` 存在。
4. 建案任一步失敗時不留下 `project/` 與暫存資料夾。
5. 驗收：竄改固定檔、新增違規檔案後報告含對應 finding。
6. 功能骨架：預覽 → 指紋不符被拒 → 確認寫入 → 驗收仍通過；插入標記生效。
7. 版本比較：檔案差異、conventions 差異、工作區已修改標示。
8. **安全**：
   - 專案內放假的 `node_modules/typescript`（載入時寫出標記檔），驗收後標記檔不存在；
   - `.git/config` 設 `core.fsmonitor` 指向會寫標記檔的指令，驗收後標記檔不存在；
   - 子程序環境不含 `RUNNER_SECRET`。
9. studio-kit 自身：`guidelines` schema、sync 產出「開發準則」段落、`STUDIO_TRUSTED_TYPESCRIPT_DIR` 行為。

Docker 映像建置不在自動測試內；以手動 `docker build --target runner` 驗證並記錄在計畫的驗證步驟。

## 不在範圍

- 子專案 5（`studio upgrade`）：升級既有專案的規範、recipes 與 studio.mjs；本子專案的版本比較只提供資訊。
- 舊格式藍圖專案的遷移。
- `.git/hooks` 為符號連結的偵測、stop hook 遇到 lock／sync 問題時的重複阻擋（併入子專案 5）。
- 匯出專案時是否保留 `.git` 與 `core.hooksPath`：計畫階段先確認 `ExportProject` 的行為；若不保留，則在匯出說明加上「新環境執行 `node .studio/studio.mjs sync --yes`」，不在本子專案改匯出邏輯。

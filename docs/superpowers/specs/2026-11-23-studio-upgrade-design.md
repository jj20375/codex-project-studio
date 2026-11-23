# 子專案 5：`studio upgrade` 與 Studio 升級整合設計

## 背景與目標

子專案 1～4 讓每個專案帶著自己的 `.studio/`（規範、功能範本、lock、studio.mjs、hooks），Studio 也能發布藍圖新版本、在聊天中比較版本差異。但已建立的專案無法跟上藍圖的後續版本：規則調整、新增或修正功能範本、新版 studio.mjs 都只能手動搬過去，`studio check` 也會因為 lock 不符而要求負責人逐項處理。

本子專案提供 `studio upgrade`：只更新專案的**治理層**（`.studio/` 內的規範、功能範本、studio.mjs，以及 sync 管理的 AI 規則文件與 hooks），不碰業務程式；並在 Studio 的專案對話框提供「升級到藍圖新版」，沿用功能骨架的預覽／確認流程。

已確認的需求：

1. **指令**：`node <新版>/studio.mjs upgrade --from <範本資料夾> [--yes] [--json] [--allow-downgrade]`，與 `new`／`sync` 相同模式：預設只列出變更，`--yes` 才寫入，結束碼 0／1／2，`--json` 輸出報告。來源是含 `.studio/` 的資料夾（藍圖範本或解開的已發布版本），由**新版** studio.mjs 執行，執行中的檔案會安裝成專案的 `.studio/studio.mjs`。
2. **更新與保留**：`.studio/studio.mjs` 換成執行中的檔案；`.studio/recipes/**` 整批換成來源的；`conventions.json` 的規則欄位以來源取代，`exceptions`、`variables`、`ignore` 由專案保留，`guidelines` 來源非空才取代；之後依新規範執行 sync 並重新 lock；最後做一次不執行外部指令的 `check`，回報既有程式在新規則下的問題，不自動修正。
3. **拒絕**：專案 `.studio/` 與 lock 不符、來源版本不高於專案（除非 `--allow-downgrade`）、來源規範或範本不合法時整體拒絕、不寫入；寫入沿用 `applyPlan`（獨占建立、不跟隨符號連結、失敗全部還原）；來源的符號連結、過大檔案與異常路徑一律拒絕；Node ≥ 24。
4. **併入的後續修正**：`.git/hooks` 為符號連結時視同已有 hook；Stop hook 不因 AI 無法修正的 lock／sync 問題而阻擋；`listFiles`／`createReader` 不讀取上層資料夾是符號連結的路徑。
5. **Studio 整合**：專案對話框新增「升級到藍圖新版」，選擇較新的已發布版本 → 預覽 → 確認套用；API 以 `renderBlueprint` 展開目標版本，只把 `.studio/**` 送給新的 runner 方法 `runner/projectUpgrade`；套用成功後更新聊天的藍圖快照。

**完成條件**：

- 以 `blueprints/astro-nestjs` 發布 v1 建立專案，修改範本後發布 v2；在 Studio 預覽升級可看到 `.studio` 檔案、規則欄位、AI 規則同步與保留設定的變更清單，確認後專案的 `conventions.json` 為 v2、`.studio/studio.mjs` 等於 runner 映像內的版本、`node .studio/studio.mjs check` 結束碼 0、聊天的藍圖快照為 v2；業務檔案未被修改。
- 再次對同一來源執行 `upgrade` 沒有任何變更（冪等）。
- 竄改專案 `.studio/` 而未 lock、來源含符號連結或不合法規範時，升級被拒絕且沒有寫入任何檔案。
- `npm run check`、`npm run build`、`npm test` 全過，`npm run test:integration` 的藍圖升級段落通過。

## 1. 指令與流程

```bash
node /path/to/new/studio.mjs upgrade --from /path/to/template           # 預覽
node /path/to/new/studio.mjs upgrade --from /path/to/template --yes     # 寫入
node /path/to/new/studio.mjs upgrade --from /path/to/template --json
```

- `--root <path>` 與其他指令相同，指定專案根目錄（預設由工作目錄往上找 `.studio/conventions.json`）。
- `--from` 必填，可為相對路徑（以工作目錄解析）；`--from`、`--allow-downgrade` 只能搭配 `upgrade`；`--yes`、`--json` 可搭配 `upgrade`。
- Node 版本不足時與其他非 hook 指令相同，結束碼 2（`versionGateExitCode` 已涵蓋，不需另外處理）。

### 執行中的 studio.mjs 從哪裡來

進入點 `bin.ts` 以 `fileURLToPath(import.meta.url)` 取得自身路徑，放進 `CliIo.binaryPath`。打包後 `import.meta.url` 就是 studio.mjs 本身（Node 預設會把主程式的符號連結解析成實際路徑）。`upgrade` 讀取該檔並確認：

- 是一般檔案、不超過 8 MiB；
- 開頭是打包時的 banner：`#!/usr/bin/env node` 換行 `// studio <版本>：`。

不符合時（例如以原始碼 `src/bin.ts` 執行，或測試在同一程序內呼叫 `main` 而沒有提供 `binaryPath`）整體拒絕：「目前執行的不是打包後的 studio.mjs，無法安裝到專案」。專案現有 `.studio/studio.mjs` 的版本以同一個 banner 解析，解析不到時顯示為未知。

### 步驟

所有檢查都在寫入前完成，任何一項失敗即以報告的 `errors` 回報、結束碼 2、不寫入：

1. 確認執行中的 studio.mjs（上一節）。
2. 讀取並驗證專案 `conventions.json`；以 `approvalErrors` 確認專案 `.studio/` 與 lock 一致（lock 不存在、規範或範本與 lock 不符都拒絕）。
3. 讀取來源（第 3 節的安全規則）：`.studio/conventions.json` 與 `.studio/recipes/**`；`.studio` 內其他項目列入 `ignored`；`.studio` 以外的內容完全不讀取。
4. 合併規範（第 2 節），以 `parseConventions` 驗證合併結果；規範名稱必須相同；版本閘門（第 3 節）。
5. 以合併後的規範載入來源的全部範本（`loadAllRecipes`），任何範本錯誤都拒絕。
6. 讀取專案現有 `.studio/recipes/**`（同樣不跟隨符號連結），算出範本的新增、修改與移除。
7. 算出 `.studio/studio.mjs` 的新增或更新、`conventions.json` 是否需要改寫。
8. 以合併後的規範與來源範本呼叫 `planSync`，得到 AGENTS.md、CLAUDE.md、`.claude/settings.json`、`.studio/hooks/pre-commit` 與 `core.hooksPath` 的狀態。
9. 計算新的 lock（第 2 節）；與現有 lock 除 `lockedAt` 外都相同時不改寫。
10. 未加 `--yes`：輸出報告，結束碼 0。
11. 加 `--yes`：上述所有新增、修改與刪除放進**同一個** `applyPlan`（任何一步失敗全部還原）；成功後依 sync 的規則補 pre-commit 執行權限、需要時設定 `core.hooksPath`；刪除範本後留下的空資料夾一併移除；最後以完整模式（不執行外部指令）執行 `check`，放進報告的 `check`。

### 結束碼

| 結束碼 | 意義 |
|---|---|
| 0 | 預覽、已寫入（或已是最新）且寫入後檢查通過 |
| 1 | 已寫入，但寫入後檢查有未通過的項目（既有程式不符合新規則；不自動修正） |
| 2 | 拒絕（未核准、來源不合法、版本閘門、非打包執行）、參數錯誤、寫入失敗已還原、寫入後步驟失敗 |

`--json` 在 0／1／2 都輸出報告。

### JSON 輸出

```ts
interface UpgradeReport {
  from: { name: string; version: string } | null;      // 專案目前的規範；讀不到時為 null
  to: { name: string; version: string } | null;        // 來源規範；讀不到時為 null
  studio: { from: string | null; to: string };         // 專案現有與執行中 studio.mjs 的版本
  files: Array<{
    path: string;                                      // 專案相對路徑，依路徑排序
    action: 'create' | 'update' | 'remove';
    kind: 'studio' | 'conventions' | 'recipe' | 'lock' | 'sync';
    sha256: string | null;                             // 新內容的 hashText；remove 與 lock（含時間戳記）為 null
  }>;
  rules: {
    changed: string[];                                 // 內容改變的規範欄位，依 replacedFields 的順序，guidelines 在最後
    guidelines: 'source' | 'project';                  // 開發準則取自來源或保留專案
    preserved: {                                       // 專案保留的設定，讓負責人審查
      exceptions: Array<{ rule: string; path: string; approvedBy: string }>;
      variables: string[];                             // 鍵名
      ignore: string[];
    };
    addedVariables: string[];                          // 由來源補上的變數鍵
  };
  sync: SyncTargetState[];                             // 與 sync 報告相同；規範沒有 sync 時為空陣列
  ignored: Array<{ path: string; reason: string }>;    // 來源 .studio 內未使用的項目
  notes: string[];                                     // 補充說明（新增固定檔的鎖定方式、未套用的來源例外等）
  applied: boolean;                                    // 已執行寫入（--yes 且沒有錯誤）；沒有任何變更時也是 true
  check: CheckReport | null;                           // 寫入後的檢查；預覽時為 null
  errors: Array<{ path: string; message: string }>;
}
```

錯誤訊息與報告只使用專案相對路徑或「來源 …」的相對路徑，不含任何絕對路徑。

## 2. 更新與保留的內容

| 項目 | 處理方式 |
|---|---|
| `.studio/studio.mjs` | 換成執行中的 studio.mjs（不存在時新增）；內容相同則不變 |
| `.studio/recipes/**` | 整批換成來源的：來源有、專案沒有 → 新增；內容不同 → 修改；專案有、來源沒有 → 刪除（並移除留下的空資料夾） |
| `conventions.json` 規則欄位 | `schemaVersion`、`name`、`version`、`description`、`layers`、`boundaries`、`required`、`naming`、`headers`、`content`、`fixed`、`commands`、`adapters`、`sync` 以來源為準；來源沒有的欄位在結果中也不存在（使用預設值） |
| `exceptions`、`ignore` | 保留專案的；來源不同時只在 `notes` 說明，不套用 |
| `variables` | 保留專案的值；來源有而專案沒有的鍵**補上**（見「與原設計的差異」第 3 點），列在 `rules.addedVariables` |
| `guidelines` | 來源非空 → 取來源（Studio 展開時已注入所選能力）；來源沒有或為空 → 保留專案的 |
| AGENTS.md／CLAUDE.md 管理區塊、`.claude/settings.json`、`.studio/hooks/pre-commit`、`core.hooksPath` | 依合併後的規範與來源範本以 sync 的邏輯重新產生；手寫內容與其他設定保留，「需要手動處理」的項目照 sync 的規則列出，不視為錯誤 |
| `.studio/lock.json` | 依新規範與新範本重新產生；`fixed` 中**仍為固定檔**的路徑沿用舊 lock 的雜湊，新加入的固定檔以專案目前內容鎖定並寫進 `notes`；除 `lockedAt` 外內容相同時不改寫 |
| 其他所有檔案（業務程式、`.studio` 內其他檔案、來源 `.studio` 以外的內容） | 不讀取、不寫入 |

合併的實作細節：

- 以 JSON 原文（不是 zod 套用預設值後的物件）合併，避免把預設值寫進檔案。鍵順序依來源，來源沒有的保留欄位依 `guidelines`、`ignore`、`exceptions`、`variables` 附加在最後；輸出為 2 空白縮排 JSON 加結尾換行，與 API 的 `injectGuidelines` 一致。
- `conventions.json` 只在合併結果與專案原文**語意不同**（鍵排序後比較）時才改寫，專案自己的排版因此在無變更時不會被動到。
- `rules.changed` 也以鍵排序後的 JSON 比較，未改變的欄位不列出。

## 3. 拒絕條件與安全

### 版本閘門

版本以 `X.Y.Z` 數字逐段比較：

| 來源與專案 | 處理 |
|---|---|
| 來源較新 | 允許 |
| 版本相同，且規範（語意）與範本都相同 | 允許：只會更新 studio.mjs、sync 目標或 lock（重複執行同一次升級即屬此類，報告沒有任何變更） |
| 版本相同但規範或範本不同 | 拒絕，除非 `--allow-downgrade`；訊息提示提高來源版本 |
| 來源較舊 | 拒絕，除非 `--allow-downgrade` |
| 規範名稱不同 | 一律拒絕：不是同一套藍圖 |

### 來源與專案的讀取規則

來源的 `.studio/`、`.studio/recipes/**` 與專案的 `.studio/recipes/**` 都以 `lstat` 逐層走訪、不跟隨符號連結：

- 任何符號連結（含 `.studio` 或 `recipes` 本身）、非一般檔案或資料夾 → 拒絕；
- 單檔超過 1 MiB、含 NUL 位元組 → 拒絕；
- 每段名稱須符合 `/^[A-Za-z0-9._-]+$/`、路徑 ≤ 240 字、深度 ≤ 8；來源範本最多 512 個檔案、合計 4 MiB；
- 專案 `.studio/studio.mjs` 存在但不是一般檔案或超過 8 MiB → 拒絕。

### 寫入

- 寫入只透過 `applyPlan`，本子專案為它加入「刪除」：刪除前確認檔案仍是產生清單時的內容、上層資料夾不是符號連結；寫入順序為新增 → 修改 → 刪除，任何一步失敗依反向順序全部還原（刪除的檔案以原內容重建）。
- 不寫入 `.studio/` 與 sync 目標以外的任何位置；來源 `.studio` 以外的內容不讀取，自然不會被寫入。
- git 只用到 `ls-files`、`rev-parse`、`config --get core.hooksPath` 與 `config core.hooksPath .studio/hooks`，不執行 `diff`／`status` 等會觸發 filter 驅動程式的指令。

### 治理層的取捨（須寫進 README）

- 專案 lock 只能偵測**未經核准**的修改；若 Codex 修改 `.studio/` 後自行 `studio lock`，升級不會拒絕。升級會以來源取代規則欄位與範本，但 `exceptions`、`variables`、`ignore` 依需求保留，因此報告列出全部保留設定（含每筆例外的核准人），負責人應在確認前審查。
- 不合併業務程式、不做 conventions 的三方合併（除了保留欄位規則外，以來源為準）；固定檔的內容不會隨新版更新。

## 4. 併入的後續修正

### (a) `.git/hooks` 為符號連結

`readHooksPath` 目前以 `readdirSync` 列出 `.git/hooks` 中的檔案，`.git/hooks` 本身是符號連結（例如指向共用 hook 資料夾）時不會察覺，hook 檔是符號連結時也不算數，sync 會直接設定 `core.hooksPath`，讓它們失效。

- `HooksPathState` 的 `existing-hooks` 增加選填欄位 `linked?: boolean`；`.git/hooks` 是符號連結時一律回報 `existing-hooks`（即使連結目標沒有 hook）。
- 列出 hook 時，符號連結的項目也算（排除 `.sample`）。
- `planSync` 的手動說明：`linked` 時為「.git/hooks 是符號連結（含 …）；設定 core.hooksPath 會停用它們。…」，其餘維持原文字。

### (b) Stop hook 不因 lock／sync 問題阻擋

`hook claude-stop` 目前只要報告未通過就以結束碼 2 阻擋一次；但 `lock`（只有負責人能重新 lock）與 `sync`（需執行 sync，會寫入 AI 被要求不可修改的 `.studio/hooks`）不是 AI 能修正的問題，阻擋只會讓 AI 白跑一輪。

- 規範設定錯誤：維持原行為（結束碼 2，讓 AI 告知使用者）。
- 未核准的問題**只有** `lock`／`sync`、且外部指令都通過 → 結束碼 1：stderr 列出這些問題（最多 20 筆）並說明「需由負責人處理（AI 無法修正，未阻擋本次結束）」。Claude Code 對結束碼 1 會把 stderr 顯示給使用者、不擋 AI。
- 還有其他問題 → 維持結束碼 2 與完整報告，報告後加一行「其中「規範鎖定」與「AI 規則同步」的問題需由負責人處理，AI 不必修正，請告知使用者」。
- `claude-post-edit` 不變（它只回報被編輯檔案的問題；AI 編輯 AGENTS.md 管理區塊造成的 `sync` 問題是 AI 可以還原的）。

### (c) 不讀取經過符號連結上層資料夾的路徑

`listFiles` 以 `git ls-files --cached` 列檔後只對最後一段 `lstat`；被竄改的 git 索引可以列出 `p/secret.txt`，而 `p` 是指向專案外的連結，`createReader` 就會讀到專案外的檔案（審查已實際重現）。

- 新增 `parentState({ root })`：逐層 `lstat` 檔案的每一層上層資料夾（依資料夾快取），回傳 `ok`、`missing`（不存在或不是資料夾）或 `linked`（是符號連結）。逐層 lstat 比「realpath 在專案內」更嚴格：專案內互相連結的資料夾也一律略過，但 git 本來就不會追蹤連結資料夾底下的檔案，正常專案不受影響。
- `listFiles`：先檢查上層，`linked` 列入略過（原因「上層資料夾是符號連結」），`missing` 照舊忽略；再做原本的最後一段 lstat。
- `createReader`：上層 `linked` 回傳 `{ skip: '上層資料夾是符號連結' }`，`missing` 回傳 `{ skip: '無法讀取' }`；路徑含空段、`.` 或 `..` 一律 `無法讀取`。
- `project-io.ts` 的 `readRegularFile` 同樣先檢查上層，非 `ok` 回傳 `null`。

## 5. Studio 整合

### 資料流

```
使用者在專案對話框選擇較新的已發布版本 → POST sessions/:id/blueprint/upgrade { version }
API planProjectUpgrade
  1. sessionBlueprint 取得目前快照（版本與 digest 必須相符）
  2. 目標版本必須比快照新（否則 400「只能升級到比目前更新的藍圖版本」）
  3. 與「比較版本」相同的能力篩選：目標版本未提供的能力移除，selectionSnapshot 補上依賴
  4. renderBlueprint（替換 {{projectName}}、注入所選能力的 guidelines）
  5. 只取 .studio/conventions.json 與 .studio/recipes/** 送給 runner
→ runner/projectUpgrade { sessionId, files, digest? }
  a. 驗證輸入（路徑白名單、數量、總量、大小寫重複）
  b. projectRoot（工作區、session、project 皆為真實資料夾）
  c. 在 realpath(os.tmpdir()) 建立 studio-upgrade-XXXXXX，以 wx 寫入檔案
  d. runStudio：upgrade --from <暫存> --json（預覽）；有 digest 時比對後再加 --yes
  e. finally 刪除暫存資料夾
← { report, digest }；API 附上 addedCapabilities、removedCapabilities
使用者確認 → 同一路由帶 digest → 套用 → API 更新聊天的 selection
```

### runner：`runner/projectUpgrade`

- 輸入：`{ sessionId: uuid, files: Array<{ path, text }>, digest?: 64 位十六進位 }`（strict）。路徑沿用建案的安全字元規則，另外只接受 `.studio/conventions.json` 與 `.studio/recipes/` 底下的檔案（因此 lock、studio.mjs、hooks 與 `.git` 都進不來）；必須包含 `.studio/conventions.json`；1～200 個、合計 640 KiB、大小寫不分不可重複。
- `runStudio` 守門擴充：
  - 禁止旗標加入 `--allow-downgrade`（Studio 永遠不降版），`--changed`／`--staged` 維持禁止；
  - `--from` 只能出現一次、只能搭配 `upgrade`、不接受 `--from=…` 形式，值必須是 `realpath(os.tmpdir())` 底下名稱為 `studio-upgrade-` 加 6 碼英數字的實際資料夾（存在、不是連結、realpath 等於自身）；否則 `SafeError('不允許的 studio 參數')`。
- 報告解析：結束碼 0／1／2、輸出 ≤ 3 MiB、是含 `files`／`errors`／`sync` 陣列與 `applied` 布林的物件；解析前把暫存來源與專案的絕對路徑換成 `<來源>`／`<專案>`（防禦性處理，studio 本身不輸出絕對路徑）。
- 指紋：`sha256(JSON.stringify({ from, to, files, rules, sync }))`。`files` 已帶每個新內容的雜湊（lock 除外，因含時間戳記），規則與 sync 狀態也在內，因此任何內容差異都會改變指紋。
- 預覽過期 → `SafeError('升級清單已變更，請重新預覽', 'stale-digest')`；重新預覽有 `errors` 時不寫入，直接回傳預覽。
- 逾時：預覽 120 秒、套用 180 秒（含寫入後完整檢查）。
- 映像內的 studio.mjs 就是安裝到專案的版本：已發布藍圖不含 studio.mjs（保留路徑），所以 Studio 升級同時把專案的 studio.mjs 更新成 runner 映像的版本。

### 預覽過期改以錯誤代碼判斷

目前 API 以字串比對「功能清單已變更，請重新預覽」決定回 409（審查列為脆弱耦合）。成本很低，因此一併改為代碼：

- runner 的 `SafeError` 增加選填 `code`（目前只有 `'stale-digest'`），`main.ts` 回應 `{ message, code }`；
- API 的 `rpc` 對非 2xx 回應丟出 `RunnerError`（`Error` 子類別，帶 `code`），訊息不變；
- `projectFeature` 與新的 `upgradeProject` 都以 `error instanceof RunnerError && error.code === 'stale-digest'` 轉 409，不再比對文字。

### API

- 路由：`POST sessions/:id/blueprint/upgrade`，body `{ version, digest? }`（zod strict）。
- 沒有 `digest`：預覽，不加鎖、有進行中任務也可預覽；runner 失敗轉 400（帶 runner 的安全訊息）。
- 有 `digest`：與功能骨架相同的 `ticking`／`projectOperations` 互斥、「沒有排隊／執行中任務且最新任務不是剛取消」檢查（訊息「請在任務停止後再升級藍圖」）；`stale-digest` → 409；其他 → 400。
- runner 回報 `report.applied === true` 後，以 `session.update({ selection })` 寫入新的選擇快照：`{ catalogVersion, templateVersion, capabilities }` 取自目標版本的 `selectionSnapshot`，`blueprint` 為 `{ name: 原專案代號, version: 目標版本, digest: 目標版本的發布 digest }`；`applied` 為 false 時不更新。之後 `emit({ type: 'refresh', sessionId })`。
- **runner 成功但更新資料庫失敗**：回 400「專案已升級，但無法更新聊天的藍圖紀錄；請重新整理後再執行一次升級，不會重複寫入」。此時快照仍是舊版、專案已是新版；再次升級到同一版本時，studio 的版本閘門屬於「版本相同、內容相同」→ 沒有任何變更，套用後 `applied` 為 true，快照隨即更新，因此重試是冪等的。在此之前「比較版本」仍以舊快照為基準正常運作，驗收與功能骨架不依賴快照版本。
- 逾時表 `methodTimeoutMs` 新增 `runner/projectUpgrade: 360_000`（預覽 120 + 套用 180 秒，加餘裕），並列入專案方法與「逾時後可能仍在寫入」的方法；傳輸層維持 node:http（不引入 undici，Node 20 與 24 都能載入）。
- 不需要資料庫 migration（`selection` 為 JSON 欄位）。

### 前端

`ProjectBlueprint.tsx` 新增「升級到藍圖新版」區塊（只在有較新的已發布版本時顯示）：

- 版本選單取自與「比較版本」相同的版本清單，只列出比目前新的版本（由新到舊）。
- 「預覽升級」→ 顯示：版本與 studio 版本變化、能力增減、檔案清單（依新增／更新／移除分組並標示種類）、變更的規則欄位、開發準則來源、**保留的專案設定**（例外逐筆列出核准人，提示負責人確認仍需保留）、補上的變數、AI 規則同步中需要手動處理的項目、忽略的來源項目、說明；`errors` 以 `form-error form-error-multiline` 與 `role="alert"` 顯示。
- 「確認升級」只在有預覽、沒有錯誤、尚未套用、非處理中時可按；切換版本即清除預覽與結果；確認時只送目前預覽的 `digest`。
- 套用成功後清除舊的驗收、功能預覽與比較結果，顯示「已升級到 X」與寫入後的檢查摘要（重用 `CheckSummary`），呼叫 `onFilesChanged()` 讓聊天快照、版本清單與範本清單重新讀取。
- 純邏輯（版本比較、可升級版本、檔案分組、可否確認、規則欄位名稱）放在 `upgradeView.ts` 並有單元測試；所有文字為繁體中文。

### 文件

README「架構藍圖與驗收」新增「升級到藍圖新版」：CLI 用法、更新與保留的內容、拒絕條件、Studio 流程與快照更新、安全模型，以及誠實的限制（不遷移業務程式、除保留欄位外不做三方合併、固定檔內容不更新、保留的例外需人工審查、建議升級前先 commit 並在升級後以 `git diff` 審查）。

## 6. 安全

| 風險 | 對策 |
|---|---|
| 來源夾帶專案外寫入 | 只讀 `.studio/conventions.json` 與 `.studio/recipes/**`；寫入只透過 `applyPlan`，目標都是 `.studio/` 與 sync 目標 |
| 來源以符號連結讀取主機檔案 | 逐層 lstat、不跟隨連結，遇到連結整體拒絕 |
| 不合法或惡意規範 | 合併後以 `parseConventions` 驗證，範本以 `loadAllRecipes` 驗證；名稱不同拒絕 |
| 專案被竄改後升級 | `approvalErrors` 不通過就拒絕；保留設定全部列出供審查 |
| 寫入一半失敗 | 單一 `applyPlan`，失敗依反向順序還原新增、修改與刪除 |
| runner 被引導讀取主機任意資料夾 | `--from` 只能是 runner 自己以 mkdtemp 建立的暫存資料夾；`--allow-downgrade`、`--changed`、`--staged` 禁止 |
| 專案 `.git/config` 的指令設定 | 升級只用不執行驅動程式的 git 指令；runner 環境變數維持覆寫 `core.fsmonitor`、隔離系統與全域設定 |
| 暫存資料殘留 | runner 在 `finally` 刪除暫存來源（成功、過期、失敗、逾時皆然） |
| 錯誤訊息洩漏路徑 | studio 只輸出相對路徑；runner 解析前再替換絕對路徑；API 只轉發 runner 的安全訊息 |
| 讀取經連結資料夾的專案外檔案 | 第 4(c) 節 |

## 7. 測試

| 測試檔 | 範圍 |
|---|---|
| `tests/studio-kit-host.test.ts`（擴充） | 被竄改的 git 索引列出連結資料夾內的檔案：列入略過、讀取回報原因、`readRegularFile` 為 null；`check` 不讀到專案外內容 |
| `tests/studio-kit-sync.test.ts`、`tests/studio-kit-sync-cli.test.ts`（擴充） | `linked` 的手動說明；`.git/hooks` 為連結（目標有／沒有 hook）、hook 檔為連結時不設定 `core.hooksPath` |
| `tests/studio-kit-hook-cli.test.ts`（擴充） | Stop 只有 lock／sync 問題回 1、混合問題回 2 並附說明、設定錯誤仍回 2 |
| `tests/studio-kit-apply.test.ts`（擴充） | 刪除、刪除前檢查、刪除後失敗的還原 |
| `tests/studio-kit-upgrade.test.ts`（新增） | 版本比較、規範合併各欄位規則、語意比較、lock 計算、banner 解析、範本差異、來源與專案子樹的讀取規則 |
| `tests/studio-kit-upgrade-cli.test.ts`（新增） | 打包後執行：參數、非打包執行、預覽不寫入、寫入、保留與取代規則、冪等、寫入後檢查、各拒絕條件、來源安全、失敗還原、`--json`、hook 與 pre-commit 仍可用 |
| `tests/runner-upgrade.test.ts`（新增） | 真實 studio.mjs：預覽、套用、指紋過期、冪等、被竄改專案、輸入白名單、`runStudio` 守門、惡意 `.git/config`、輸出不含絕對路徑、各路徑都刪除暫存 |
| `tests/project-service.test.ts`（擴充） | 升級預覽／套用的鎖、任務檢查、409／400、快照更新與失敗、真實串接；功能骨架改以代碼判斷 409 |
| `tests/runner-rpc.test.ts`（擴充） | `runner/projectUpgrade` 逾時與傳輸層、`RunnerError` 帶代碼 |
| `tests/upgrade-view.test.ts`（新增） | 前端純邏輯 |
| `tests/integration.mjs`（擴充） | 真實 MariaDB：發布 v1 建案 → 發布 v2 → 預覽 → 錯誤指紋 409 → 套用 → 驗收通過 → 快照為 v2 → 再升級同版本 400 |

測試在 Node 24 執行；API 與 runner 新增的程式碼必須能在 Node 20 載入（開發伺服器以 Node 20 執行 API）。

## 與原設計的差異

1. **相同版本**：設計寫「來源版本不高於專案就拒絕」，但這會讓「再次升級＝沒有變更」與「資料庫更新失敗後重試」無法成立。調整為：版本相同且規範、範本都相同時允許（只會更新 studio.mjs、sync 目標或 lock）；版本相同但內容不同仍拒絕（除非 `--allow-downgrade`）。
2. **規範名稱不同一律拒絕**：設計把 `name` 列為以來源取代的欄位；名稱不同代表來源是另一套藍圖，取代會讓專案悄悄換規範，因此改為拒絕（相同名稱時取代沒有效果）。
3. **`variables` 補上來源新增的鍵**：嚴格只保留專案的 `variables`，新版範本若使用新變數（`{{project.x}}`）就無法通過範本驗證、升級永遠失敗。改為保留專案已有的值、補上專案沒有的鍵並在報告列出；`exceptions`、`ignore` 仍嚴格保留專案的，來源不同時只在 `notes` 說明。
4. **固定檔的 lock**：設計只說「重新 lock」。若以專案目前內容重算固定檔雜湊，等於替先前被竄改的固定檔核准；因此仍為固定檔的路徑沿用舊雜湊，只有新加入的固定檔以專案目前內容鎖定並寫進 `notes`。固定檔本身不在 `.studio/`，其內容不會隨新版更新。
5. **lock 只在內容改變時改寫**：`lockedAt` 每次都不同，若一律改寫就沒有冪等；改為除 `lockedAt` 外相同時不改寫。
6. **Stop hook 用結束碼 1 而不是 0**：結束碼 0 時 Claude Code 不會把訊息給使用者；1 是本工具既有的「不擋 AI、只顯示給使用者」語意。設定錯誤維持結束碼 2。
7. **符號連結上層以逐層 lstat 判定**：比「realpath 在專案內」更嚴格（專案內互相連結的資料夾也略過），實作簡單且沒有正常使用情境受影響。
8. **預覽過期改以錯誤代碼判斷**：設計允許「成本低就做」；同時套用到既有的功能骨架，移除字串比對。
9. **Studio 只升級、不降版，也不會把版本相同視為升級**：API 拒絕不比快照新的版本，runner 禁止 `--allow-downgrade`。快照更新時一併換成目標版本的 `catalogVersion`、`templateVersion` 與篩選後的 `capabilities`（與「比較版本」相同的規則），目標版本不再提供的能力會從快照移除，報告列出能力增減。
10. **`.git/hooks` 為連結時的狀態**：以 `existing-hooks` 加上 `linked` 旗標表示，而不是新增一種狀態，讓既有的手動處理流程不變。

## 不在範圍

- 業務程式的遷移或三方合併；固定檔內容的更新。
- 舊格式藍圖專案（子專案 4 之前）的升級。
- 降版的 Studio 介面（CLI 的 `--allow-downgrade` 只給開發者在本機使用）。
- 匯出後專案的自動升級；升級一次跨多個版本時不會逐版套用，而是直接比對目前專案與目標版本。
- 升級前自動 commit 或建立備份（README 建議使用者先 commit）。

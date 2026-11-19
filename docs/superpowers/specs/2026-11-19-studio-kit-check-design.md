# studio-kit 子專案 1：規範格式、檢查引擎與 `studio check` 設計

## 背景與目標

使用者以 AI（Claude Code、Codex CLI）開發，且專案在 Studio 建立、匯出後才進行日常開發，技術棧跨語言（TypeScript、C#／ASP.NET Core、Python 等）。現況有四個問題：

1. 命名與架構規則同時寫在 `AGENTS.md` 文字、能力目錄條文、藍圖 `rules` 三處，容易不同步。
2. 藍圖撰寫全靠手動列檔，功能產生器只有後端一種。
3. AI 無法在開發過程中自行驗收。
4. 專案匯出後就沒有任何規範檢查。

整體方案（方案 A）：每個專案自帶 `.studio/` 規範包與單檔 CLI，AI 開發時直接呼叫。整體拆成五個子專案，本文件只涵蓋**子專案 1**：

| 子專案 | 內容 | 本文件 |
|---|---|---|
| 1 | 規範格式、檢查引擎、`studio check`、`studio lock` | ✅ |
| 2 | 功能範本與 `studio new` | 之後 |
| 3 | `studio sync` 產生 AGENTS.md／CLAUDE.md、Claude Code hook、git hook、CI 範本 | 之後 |
| 4 | Studio 整合：藍圖改為規範包、建案寫入 `.studio/`、Studio 驗收改用同一引擎 | 之後 |
| 5 | `studio upgrade` 舊專案升級 | 之後 |

**子專案 1 的完成條件**：在任何含 `.studio/conventions.json` 的專案根目錄執行 `node .studio/studio.mjs check`，能以同一套規則檢查 TS/JS、C#、Python 專案的結構、命名、檔頭、禁止寫法、分層依賴與固定檔，執行該語言的原生檢查指令，並以結束碼與 JSON 回報給 AI 和 CI。

## 1. 架構與放置位置

### Studio repo 內的位置

```text
packages/
  studio-kit/
    package.json        名稱 @workspace/studio-kit；scripts: check、build
    tsconfig.json       strict
    build.mjs           以 esbuild 打包 src/cli.ts 為 dist/studio.mjs
    src/
      cli.ts            參數解析、呼叫引擎與指令、輸出與結束碼（有副作用）
      files.ts          列出與讀取專案檔案、git 變動清單（有副作用）
      commands.ts       執行 conventions 宣告的外部指令（有副作用）
      validation.ts     conventions.json 與 lock.json 的 zod schema
      engine.ts         checkProject：串接各規則、套用例外（純函式）
      naming.ts         命名規則（純函式）
      text-rules.ts     檔頭與禁止寫法（純函式）
      imports.ts        TS/JS、C#、Python 的引用擷取（純函式）
      boundaries.ts     分層判定與依賴邊界（純函式）
      lock.ts           雜湊計算、lock 比對與產生（純函式）
      duplicate-ui.ts   選配 tsx-duplicate-ui 檢查（純函式，TypeScript 模組由呼叫端注入）
      report.ts         文字與 JSON 輸出（純函式）
```

- 根目錄 `package.json` 的 `workspaces` 改為 `["apps/*", "packages/*"]`；根目錄 `AGENTS.md` 的專案結構段落加入 `packages/`。
- 程式遵守本 repo 的 `AGENTS.md`：檔頭 `@file`、繁中 JSDoc、多參數用具名物件、strict、外部輸入用 zod（集中在 `validation.ts`）。
- 依賴：`zod`、`picomatch`（執行時，打包進 bundle）、`esbuild`（開發時）。兩者已是 repo 的間接依賴，改為明確宣告。

### 兩層分工

- **引擎（純函式）**：`checkProject({ conventions, lock, conventionsText, files, read, changed, typescript })`，不碰檔案系統與子程序。子專案 4 的 Studio 驗收直接呼叫它，餵入 Studio 自己的安全讀檔函式。
- **CLI 外殼**：負責找專案根目錄、列檔、讀檔、偵測 git 變動、解析 TypeScript 模組、執行外部指令、輸出。

### 交付

- `npm run build -w @workspace/studio-kit` 產生單一檔案 `packages/studio-kit/dist/studio.mjs`，所有執行時依賴都打包在內，檔頭註明工具版本（取自 `packages/studio-kit/package.json`）。
- 專案內的位置固定為 `.studio/studio.mjs`；規範檔為 `.studio/conventions.json`；鎖定紀錄為 `.studio/lock.json`。
- 只需要 Node.js 24 以上；啟動時版本不足即輸出說明並以結束碼 2 結束。不需要 npm 套件，專案不會多出 `package.json` 或 `node_modules`。

### 指令

```bash
node .studio/studio.mjs check                 # 完整檢查
node .studio/studio.mjs check --changed       # 只檢查 git 變動的檔案（給 hook 用）
node .studio/studio.mjs check --json          # 機器可讀輸出
node .studio/studio.mjs check --no-commands   # 略過外部指令
node .studio/studio.mjs lock                  # 記錄規範檔與固定檔的雜湊
node .studio/studio.mjs --version
```

- 專案根目錄：從目前目錄往上找第一個含 `.studio/conventions.json` 的資料夾；可用 `--root <path>` 指定。
- 參數可組合，例如 `check --changed --json`。未知參數視為工具錯誤（結束碼 2）。

## 2. `conventions.json` 格式

所有路徑為相對於專案根目錄的 POSIX 路徑。glob 以 picomatch 比對，選項 `{ dot: true }`。正規式在載入時以 `new RegExp()` 驗證，不合法即為設定錯誤。

| 欄位 | 型別 | 說明 |
|---|---|---|
| `schemaVersion` | `1` | 格式版本；工具不支援的版本回報「此規範需要較新版 studio」 |
| `name` | slug | 規範名稱 |
| `version` | `X.Y.Z` | 規範版本 |
| `description` | string，選填 | 一句話說明 |
| `ignore` | glob[]，預設 `[]` | 額外排除的路徑 |
| `layers` | `Record<slug, Layer>`，預設 `{}` | 具名分層 |
| `boundaries` | Boundary[]，預設 `[]` | 分層依賴限制 |
| `required` | `{ files: path[], directories: path[] }`，預設皆 `[]` | 必要檔案與資料夾 |
| `naming` | NamingRule[]，預設 `[]` | 檔名或資料夾名規則 |
| `headers` | HeaderRule[]，預設 `[]` | 檔頭格式 |
| `content` | ContentRule[]，預設 `[]` | 禁止寫法 |
| `fixed` | path[]，預設 `[]` | 不可修改的檔案 |
| `commands` | Command[]，預設 `[]` | 外部檢查指令 |
| `adapters` | 物件，預設 `{}` | 選配檢查 |
| `exceptions` | Exception[]，預設 `[]` | 核准的例外 |

**Layer**：`{ include: glob | glob[], modules?: string[], description: string }`
- `include`：屬於此層的檔案。
- `modules`：以命名空間或模組名稱引用此層時的樣式，`*` 為萬用字元、其餘字元照字面比對。例如 `MyApp.Infrastructure*` 符合 `MyApp.Infrastructure` 與 `MyApp.Infrastructure.Data`。TS/JS 的路徑別名或套件名稱也用此欄位（例如 `@/infrastructure/*`）。
- `description`：這一層的責任，子專案 3 會寫入 AI 規則文件。

**Boundary**：`{ from: layer, forbid: layer[], message: string }`；`from` 與 `forbid` 必須是已定義的層，否則為設定錯誤。

**NamingRule**：`{ include: glob, target?: 'file' | 'directory', style?: 'kebab-case' | 'PascalCase' | 'camelCase' | 'snake_case', pattern?: regex, stem?: 'first-dot' | 'full', message?: string }`
- `style` 與 `pattern` 至少要有一個；兩者都有時都要符合。
- `target` 預設 `file`。`directory` 時以專案檔案的上層資料夾路徑比對 `include`，檢查資料夾名稱。
- `stem` 預設 `first-dot`：取檔名第一個 `.` 之前的部分（`status.controller.ts` → `status`）；`full` 取去掉最後一個副檔名的部分。以 `.` 開頭的檔案不檢查命名。
- 一個檔案符合多條規則時，每條都要符合。
- 風格定義：kebab-case `^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`、PascalCase `^[A-Z][A-Za-z0-9]*$`、camelCase `^[a-z][A-Za-z0-9]*$`、snake_case `^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$`。

**HeaderRule**：`{ include: glob, pattern: regex, message: string }`；去掉 UTF-8 BOM 後，以不含 `m` 旗標的正規式比對檔案開頭（`pattern` 應以 `^` 開頭）。

**ContentRule**：`{ include: glob, forbid: regex, flags?: 'i', message: string }`；逐行比對，每個符合的行回報一筆，同一檔案同一規則最多 20 筆。

**Command**：`{ id: slug, name: string, run: string, cwd?: path, timeoutSeconds?: 1–3600（預設 600）, changed?: boolean（預設 false） }`；以作業系統預設 shell 執行，`cwd` 相對於專案根目錄。

**adapters**：子專案 1 只提供 `tsx-duplicate-ui: { include: glob[], minRepeats: 2–10（預設 3） }`，行為同現有 `apps/api/src/ui-duplication.ts`。

**Exception**：`{ rule: RuleId, path: path, reason: string（5–240 字）, approvedBy: string }`；`path` 為完整路徑，不接受 glob。`rule` 不可為 `lock`：規範檔被修改只能由負責人重新執行 `studio lock` 解決。

**RuleId**：`required`、`naming`、`headers`、`content`、`boundaries`、`fixed`、`lock`、`tsx-duplicate-ui`。外部指令失敗不屬於 RuleId，不能用例外略過。

### `.studio/lock.json`

```json
{ "schemaVersion": 1, "tool": "1.0.0", "lockedAt": "2026-11-19T00:00:00.000Z",
  "conventions": "<sha256>", "fixed": { ".editorconfig": "<sha256>" } }
```

- 雜湊前把 CRLF 正規化為 LF，避免 Windows 換行設定造成誤報。
- `studio lock` 重新計算並覆寫此檔；`fixed` 宣告的檔案不存在時拒絕產生，並列出缺少的檔案。

### 範例

ASP.NET Core 範例（引擎的跨語言測試範例會使用同樣結構）：

```json
{
  "schemaVersion": 1,
  "name": "aspnet-api",
  "version": "1.0.0",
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
    { "id": "format", "name": "格式檢查", "run": "dotnet format --verify-no-changes" },
    { "id": "build", "name": "建置", "run": "dotnet build -warnaserror" }
  ],
  "exceptions": [{ "rule": "naming", "path": "src/Api/Controllers/HealthCheck.cs", "reason": "沿用既有監控路徑", "approvedBy": "tony" }]
}
```

現有 `blueprints/astro-nestjs/architecture.blueprint.json` 的 `rules` 會轉寫為同格式的範例，作為與現行驗收的一致性測試：
- `naming` → `naming`（`style`）。
- `comments` → `headers`（`^/\*\* @file [^\r\n]+\*/`）。
- `style` 中可用正規式表達的部分（`: any`、行尾空白）→ `content`；需要語法樹的部分（多參數、strict）交給 `commands` 的 `tsc`。
- `boundaries` → 具名 `layers` 加 `boundaries`。
- `directories` → `required.directories`；`fixedFiles` → `fixed`；`duplication` → `adapters.tsx-duplicate-ui`。

## 3. 檢查引擎

### 執行順序

1. **載入規範**：讀取 `.studio/conventions.json`，JSON 解析失敗或 zod 驗證失敗、正規式不合法、`boundaries` 引用未定義的層，一律為設定錯誤：一次列出全部問題（含 JSON 路徑，例如 `naming[1].pattern`），結束碼 2，不進行其他檢查。
2. **核對 lock**（規則 `lock`）：
   - lock 不存在 → 「尚未建立 .studio/lock.json，請由負責人確認規範後執行 studio lock」。
   - 規範檔雜湊不符 → 「規範檔已修改，需經負責人確認後重新執行 studio lock」。
   - lock 格式錯誤 → 設定錯誤（結束碼 2）。
3. **列出檔案**：
   - 有 git：`git ls-files --cached --others --exclude-standard -z`，遵守 `.gitignore`。
   - 沒有 git：走訪資料夾，預設排除 `.git`、`node_modules`、`bin`、`obj`、`dist`、`build`、`.venv`、`__pycache__`、`.astro`，並在結果註明「未使用 git」。
   - 兩者都再套用 `ignore`。符號連結、超過 1 MiB、含 NUL 位元組的檔案列入「略過」，不算失敗。`.studio/` 底下的檔案不受 `naming`、`headers`、`content`、`boundaries`、`adapters` 檢查。
4. **依序檢查**：`required` → `naming` → `headers` → `content` → `boundaries` → `fixed` → `adapters`。
5. **套用例外**：`rule` 與 `path` 都相同的問題標為「已核准」，不影響結束碼。沒有對應任何問題的例外列為「過期例外」（只提醒，不影響結束碼）。`--changed` 模式不回報過期例外，因為未檢查全部檔案。
6. **外部指令**：引擎回傳後由 CLI 依序執行 `commands`。規範設定錯誤時不執行。

### 依賴邊界

- 檔案所屬分層：所有 `include` 符合該檔案的層；可同時屬於多層，每層的限制都要遵守。
- 引用擷取（`imports.ts`）以輕量文字解析進行：先移除註解，再比對引用語法；不打包完整語法解析器。

| 語言（副檔名） | 擷取的語法 | 比對方式 |
|---|---|---|
| TS/JS（`.ts .tsx .mts .cts .js .jsx .mjs .cjs`） | `import … from '…'`、`import '…'`、`export … from '…'`、`import('…')`、`require('…')` | 相對路徑換算為專案路徑，依序嘗試原路徑、補 `.ts .tsx .js .jsx .mjs .cjs`、`/index.*`，比對被禁止層的 `include`；非相對路徑比對 `modules` |
| C#（`.cs`） | `using X.Y;`、`global using X.Y;`、`using static X.Y.Z;`、`using A = X.Y;` | 命名空間比對 `modules` |
| Python（`.py`） | `import a.b`、`import a.b as c`、`from a.b import c`、`from .x import y` | 絕對模組比對 `modules`；相對引用換算為路徑（`a/b.py` 或 `a/b/__init__.py`）比對 `include` |

- 回報行數為引用所在行，訊息附上被引用的路徑或命名空間。
- 其他副檔名不做依賴檢查，在摘要中列出「依賴檢查未支援的檔案數」。
- 已知限制（寫入工具說明）：C# 程式碼中直接寫完整命名空間、未經 `using` 的引用，以及字串拼接出的動態 `import`/`require` 不會被偵測。

### 其他規則

- `required`：檔案須存在於檔案清單；資料夾須為清單中至少一個檔案的上層。
- `fixed`：檔案須存在，且 LF 正規化後的雜湊等於 lock 紀錄；lock 沒有該檔紀錄時也算不符。
- `tsx-duplicate-ui`：TypeScript 模組由 CLI 從專案解析（先以專案根目錄 `createRequire`，再以第一個符合 `include` 的檔案所在目錄解析）；解析不到時此檢查標示為略過並說明原因，不算失敗。

### `--changed` 模式

- 變動清單：`git diff --name-only HEAD` 加上未追蹤檔案；新 repo 尚無 HEAD 時視為全部檔案。沒有 git 時為工具錯誤（結束碼 2）。
- `naming`、`headers`、`content`、`boundaries` 只檢查變動的檔案；`required`、`fixed`、`lock` 一律全檢；`tsx-duplicate-ui` 分析全部符合的檔案，但只回報至少有一個位置在變動檔案中的重複組。
- 外部指令只執行標記 `"changed": true` 的項目。

## 4. 輸出

### 文字輸出（預設）

```text
studio check：aspnet-api 1.0.0（studio 1.0.0）
✗ 依賴邊界  src/Api/Controllers/OrdersController.cs:5
            Controller 只能透過 service 取得資料（引用 MyApp.Infrastructure.Data）
✗ 命名      src/Api/Controllers/orders.cs
            Controller 檔名須為 PascalCase 並以 Controller 結尾
• 已核准    src/Api/Controllers/HealthCheck.cs 命名（沿用既有監控路徑／tony）
✓ 格式檢查  dotnet format --verify-no-changes（3.2 秒）
✗ 建置      dotnet build -warnaserror（結束碼 1）
            ……最後 20 行輸出……
結果：3 項未通過、1 項已核准、0 個過期例外；檢查 214 個檔案、略過 2 個
```

- 問題依規則順序、路徑、行數排序；同一次執行輸出穩定。
- 終端機不支援色彩或設定 `NO_COLOR` 時不輸出色碼。

### JSON 輸出（`--json`）

```ts
interface CheckReport {
  tool: { version: string };
  conventions: { name: string; version: string } | null;  // 設定錯誤時為 null
  mode: 'full' | 'changed';
  ok: boolean;                                    // 結束碼為 0 時為 true
  configErrors: Array<{ path: string; message: string }>;
  findings: Array<{
    rule: RuleId; path: string; line?: number; message: string;
    layer?: string;                               // 依賴邊界問題的來源層
    exception?: { reason: string; approvedBy: string };
  }>;
  commands: Array<{
    id: string; name: string; run: string;
    status: 'passed' | 'failed' | 'not-found' | 'timeout';
    exitCode: number | null; durationMs: number; outputTail: string; // 最後 50 行
  }>;
  skipped: Array<{ path: string; reason: string }>;  // 最多 300 筆
  staleExceptions: Array<{ rule: RuleId; path: string }>;
  summary: { files: number; failed: number; excepted: number; skipped: number; unsupportedImports: number };
}
```

### 結束碼

| 結束碼 | 意義 |
|---|---|
| 0 | 通過：沒有未核准的問題，且執行的指令全部成功 |
| 1 | 有未核准的問題，或外部指令失敗、找不到、逾時 |
| 2 | 規範或 lock 設定錯誤、參數錯誤、Node 版本不足、工具本身例外 |

`studio lock` 成功為 0，規範設定錯誤或固定檔缺少為 2。

## 5. 錯誤處理

| 狀況 | 處理 |
|---|---|
| 規範檔不存在 | 結束碼 2：「找不到 .studio/conventions.json，請在專案根目錄執行或使用 --root」 |
| 沒有 git | 完整模式改走訪資料夾並註明；`--changed` 為結束碼 2 |
| 外部指令不存在（ENOENT 或 shell 回報 127／9009） | `status: 'not-found'`，訊息「找不到指令 dotnet，請確認已安裝對應的開發工具」，與一般失敗分開顯示 |
| 外部指令逾時 | 終止整個子程序樹，`status: 'timeout'` |
| 檔案讀取失敗 | 列入略過清單並附原因 |
| 工具內部例外 | 結束碼 2，只輸出一般化訊息；加 `--debug` 才輸出堆疊 |

- 所有訊息使用繁體中文，不輸出環境變數、秘密或專案以外的絕對路徑。
- 工具除 `studio lock` 寫入 `.studio/lock.json` 外不寫入任何檔案。

## 6. 測試

測試放在根目錄 `tests/`，沿用 `node --import tsx --test tests/*.test.ts`；範例放在 `tests/fixtures/studio-kit/`。

| 測試檔 | 範圍 |
|---|---|
| `tests/studio-kit-validation.test.ts` | 合法與不合法規範：缺欄位、未知層、錯誤正規式、`style`/`pattern` 皆缺、未知 `schemaVersion`；錯誤訊息含 JSON 路徑 |
| `tests/studio-kit-rules.test.ts` | 以記憶體檔案測試每種規則、多條命名規則同時套用、資料夾命名、例外與過期例外、`--changed` 範圍、lock 與 fixed 的 LF 正規化 |
| `tests/studio-kit-imports.test.ts` | 三種語言的引用擷取，含註解中的假引用、別名 using、相對 Python 引用、`/index` 解析 |
| `tests/studio-kit-cli.test.ts` | 打包 `studio.mjs` 後在暫存資料夾實際執行：結束碼 0/1/2、文字與 JSON 輸出、`--changed`（暫存 git repo）、`lock`、外部指令以 `node -e` 模擬成功、失敗、找不到與逾時 |

範例專案：
- `tests/fixtures/studio-kit/astro-nestjs/`：由現有藍圖轉寫的 `conventions.json`，以藍圖範例檔案驗證全部通過，並驗證刻意違規（同現有 `tests/blueprints.test.ts` 的錯誤案例）會被回報。
- `tests/fixtures/studio-kit/aspnet-api/`：幾個 `.cs` 文字檔與上方 ASP.NET 範例規範，不需安裝 .NET SDK；`commands` 在測試中改為 `node -e`。

修改後須通過根目錄的 `npm run check`、`npm run build`、`npm test`。

## 不在本子專案範圍

- `studio new`、`studio sync`、`studio upgrade`、各種 hook 與 CI 範本（子專案 2、3、5）。
- Studio 後端與前端的任何修改，包括把 `apps/api/src/blueprint-audit.ts` 與 `ui-duplication.ts` 換成新引擎（子專案 4）。在那之前，重複 UI 檢查的邏輯會暫時同時存在於 `apps/api` 與 `packages/studio-kit`，子專案 4 移除 `apps/api` 的版本。
- 把 `studio.mjs` 改成不需 Node 的單一執行檔。

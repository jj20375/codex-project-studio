# studio-kit 子專案 2：功能範本與 `studio new` 設計

## 背景與目標

子專案 1 已提供 `.studio/conventions.json`、`studio check`、`studio lock`。現有的功能產生器只存在 Studio 的藍圖（`architecture.blueprint.json` 的 `generators`）中，只能新增檔案、只替換 `{{featureName}}`／`{{FeatureName}}`／`{{projectName}}`，而且專案匯出後就無法使用。

本子專案讓專案自帶功能範本（recipe），AI 在匯出後的專案中以 `studio new` 產生一致的功能骨架，並自動完成框架註冊。

已確認的需求：

1. `studio new` 只產生功能骨架（模組、頁面、元件等），建立整個新專案仍由 Studio 負責（子專案 4）。
2. 需要註冊的既有檔案，在範本作者預先放置的標記位置自動插入程式碼；找不到標記時列為「需要手動處理」，不硬改。
3. 範本除了功能名稱，可宣告額外參數（字串、選項、是非三種）。
4. 範本存放在 `.studio/recipes/<id>/`，範本檔是一般原始碼加佔位符；條件只作用在整個檔案或整段插入，不在範本檔內寫邏輯。

**完成條件**：在含 `.studio/recipes/` 的專案執行 `node .studio/studio.mjs new <範本> <名稱> --yes`，能產生檔案、在標記處插入註冊程式碼、寫入後自動以 `checkProject` 檢查異動檔案；Astro + NestJS 與 ASP.NET Core 兩個範例專案的範本產出都能通過各自的 `studio check`。

## 1. 範本格式

### 位置與探索

- 每個範本一個資料夾：`.studio/recipes/<id>/`，內含 `recipe.json` 與範本檔。`<id>` 必須等於 `recipe.json` 的 `id`。
- 不需在 `conventions.json` 登記；`studio new` 列出 `.studio/recipes/*/recipe.json`。
- 範本資料夾內只允許一般檔案；符號連結、超過 256 KiB 的範本檔視為範本設定錯誤。

### `conventions.json` 新增欄位

| 欄位 | 型別 | 說明 |
|---|---|---|
| `variables` | `Record<identifier, string>`，預設 `{}` | 專案層級固定值，例如 `{ "rootNamespace": "MyApp" }`；鍵名 `^[a-z][A-Za-z0-9]*$`，值 1–200 字、不含換行 |

### `recipe.json`

```json
{
  "schemaVersion": 1,
  "id": "api-module",
  "name": "NestJS API 模組",
  "description": "建立 controller、service、module 並註冊到 AppModule",
  "params": {
    "route":     { "type": "string",  "default": "{{name.kebab}}", "pattern": "^[a-z0-9/-]+$", "description": "路由前綴" },
    "withTests": { "type": "boolean", "default": true, "description": "產生 service 單元測試" },
    "kind":      { "type": "enum", "values": ["read", "crud"], "default": "read", "description": "端點種類" }
  },
  "files": [
    { "template": "controller.ts.tpl", "target": "apps/api/src/modules/{{name.kebab}}/{{name.kebab}}.controller.ts" },
    { "template": "service.test.ts.tpl", "target": "tests/{{name.kebab}}.service.test.ts", "when": "withTests" }
  ],
  "inserts": [
    { "target": "apps/api/src/app.module.ts", "marker": "studio:module-imports", "text": "import { {{name.pascal}}Module } from './modules/{{name.kebab}}/{{name.kebab}}.module';" },
    { "target": "apps/api/src/app.module.ts", "marker": "studio:module-list", "text": "{{name.pascal}}Module," }
  ],
  "next": ["若需要資料表，請新增 migration"]
}
```

| 欄位 | 規則 |
|---|---|
| `schemaVersion` | `1`；其他數字回報「此範本需要較新版 studio」 |
| `id` | slug（`^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`），須等於資料夾名稱 |
| `name` | 1–80 字 |
| `description` | 1–240 字 |
| `params` | 最多 16 個；鍵名 `^[a-z][A-Za-z0-9]*$`；`name` 不可作為參數名（避免與功能名稱混淆） |
| `files` | 1–32 項；`template` 為範本資料夾內的相對路徑，`target` 為專案相對路徑樣板；`when` 選填 |
| `inserts` | 0–32 項；`target` 路徑樣板、`marker`（`^studio:[a-z][a-z0-9-]*$`）、`text`（1–4000 字，可多行）；`when` 選填 |
| `next` | 0–16 則提示，每則 1–240 字，可含佔位符 |

參數型別：

| `type` | 欄位 | 值的規則 |
|---|---|---|
| `string` | `default`（選填，可含 `{{name.*}}`、`{{project.*}}`）、`pattern`（選填正規式）、`description` | 1–200 字、不含換行或控制字元；有 `pattern` 時須符合 |
| `enum` | `values`（1–16 個，各為 `^[a-z0-9][a-z0-9-]*$`）、`default`（須在 `values` 內）、`description` | 須為 `values` 之一 |
| `boolean` | `default`（必填）、`description` | `true`／`false` |

沒有 `default` 的 `string` 參數為必填。

### 佔位符

只替換完全符合 `\{\{(name|param|project)\.([A-Za-z][A-Za-z0-9]*)\}\}` 的文字；其他 `{{ … }}`（Vue、Angular、Handlebars 等）原樣保留，不需跳脫。

| 佔位符 | 值 |
|---|---|
| `{{name.kebab}}` | `customer-orders` |
| `{{name.camel}}` | `customerOrders` |
| `{{name.pascal}}` | `CustomerOrders` |
| `{{name.snake}}` | `customer_orders` |
| `{{name.constant}}` | `CUSTOMER_ORDERS` |
| `{{param.<id>}}` | 參數值；是非參數為 `true`／`false` |
| `{{project.name}}` | `conventions.json` 的 `name` |
| `{{project.<變數>}}` | `variables` 中的值 |

- 功能名稱須為 kebab-case（同上方 slug 規則），長度 1–64。
- 載入範本時掃描所有範本檔、`target`、`text`、`next` 與參數預設值：引用未宣告的參數、未定義的變數或未知的名稱寫法，都是範本設定錯誤（附檔案與佔位符），不會產生到一半才失敗。
- 參數預設值只能引用 `{{name.*}}` 與 `{{project.*}}`。

### `when` 條件

只接受三種寫法，載入時驗證：

| 寫法 | 成立條件 | 限制 |
|---|---|---|
| `withTests` | 是非參數為 `true` | 須為已宣告的 `boolean` 參數 |
| `!withTests` | 是非參數為 `false` | 同上 |
| `kind=crud` | 參數值等於 `crud` | 須為已宣告的 `enum` 或 `string` 參數；`enum` 時值須在 `values` 內 |

### 插入標記

- 目標檔案中含 `studio:<代號>` 的那一行即為標記，註解語法不限（`// studio:x`、`# studio:x`、`<!-- studio:x -->`、`{/* studio:x */}`）。比對以「`studio:<代號>` 後接非 `[a-z0-9-]` 字元或行尾」為準，避免 `studio:module` 誤中 `studio:module-list`。
- 插入內容放在標記行「上方」，每一行前面加上標記行的前導空白，因此多次插入依序往下累積。
- 冪等：把渲染後的插入內容與目標檔都逐行去除前後空白；插入內容的各行若以相同順序、連續出現在目標檔任何位置，視為已存在而略過。
- 標記出現 0 次或超過 1 次：該段插入列為「需要手動處理」，附上原因與要加入的內容。
- 目標檔案不存在：列為「需要手動處理」。

### 鎖定

- `lock.json` 新增 `recipes: Record<path, sha256>`（預設 `{}`），記錄 `.studio/recipes/` 下每個檔案 LF 正規化後的雜湊。
- `studio lock` 一併計算範本雜湊。
- `checkLock` 比對範本：範本檔新增、刪除或內容不符，各回報一筆 `lock` 問題，路徑為該範本檔，訊息「範本已修改，需經負責人確認後重新執行 studio lock」。
- 子專案 1 產生、沒有 `recipes` 欄位的舊 lock 解析為空物件；專案若沒有範本則不受影響。

## 2. 指令與流程

```bash
node .studio/studio.mjs new --list [--json]
node .studio/studio.mjs new <recipe> <name> [--<param> <value> | --<bool-param> | --no-<bool-param>]... [--yes] [--json]
```

- 參數旗標為參數代號轉成 kebab-case（`withTests` → `--with-tests`）。
- `new` 自行解析其後的參數：第一個位置參數為範本代號、第二個為功能名稱；`--yes`、`--json`、`--list`、`--root <path>`、`--debug`、`--help`／`-h`、`--version` 為通用旗標，其餘 `--x` 交給範本參數解析。同一參數重複指定、未宣告的參數、`--no-` 用在非是非參數、字串／選項參數缺值，皆為參數錯誤（結束碼 2）。
- `--help`／`--version` 仍優先於子指令（沿用子專案 1 的規則）。

### 執行步驟

1. **找根目錄並確認核准**：同 `check` 尋找專案根目錄。解析規範與 lock；規範或 lock 設定錯誤、lock 不存在、規範檔或任何範本與 lock 不符時，拒絕產生（結束碼 2），訊息說明需由負責人確認後執行 `studio lock`。
2. **載入範本**：讀取 `.studio/recipes/<recipe>/recipe.json` 與其範本檔。範本不存在時列出可用範本（結束碼 2）。驗證格式與佔位符，所有錯誤一次列出（結束碼 2）。
3. **解析參數**：驗證功能名稱與參數，套用預設值，所有錯誤一次列出（結束碼 2）。
4. **產生變更清單**（純函式，輸入為範本、參數與「讀取專案檔案」函式）：
   - **新增**：渲染 `target`。渲染後的路徑必須符合專案相對路徑規則（不可為絕對路徑、不可含 `..`、反斜線、空段落），且不在 `.studio/` 底下。同一次產生中有兩個檔案目標相同為範本設定錯誤。目標已存在列為「衝突」。
   - **修改**：每段插入依上節規則分類為「將插入」、「已存在，略過」、「需要手動處理」。同一檔案多段插入依序套用在同一份內容上。
5. **未加 `--yes`**：輸出清單，不寫入，結束碼 0（有衝突時仍為 0，但清單標示衝突）。
6. **加 `--yes`**：
   - 有任何衝突：不寫入任何檔案，結束碼 1。
   - 寫入前確認每個目標路徑的各層上層資料夾都不是符號連結；新增檔案以 `wx` 模式開啟（避免競態覆蓋），修改檔案先比對內容仍與產生清單時相同。
   - 新增檔案一律使用 LF；插入時沿用目標檔既有的換行（含 `\r\n` 即使用 CRLF）。
   - 任何一步失敗：刪除本次新建的檔案與新建的空資料夾、把修改過的檔案寫回原內容，結束碼 2，訊息不含絕對路徑。
7. **寫入後檢查**：重新列出專案檔案，以 `checkProject` 執行一次檢查，`changed` 為本次新增與修改的檔案，不執行外部指令。有未核准的問題時結束碼 1，代表範本需修正。
8. **提示**：輸出渲染後的 `next` 與所有「需要手動處理」項目。

### 結束碼

| 結束碼 | 意義 |
|---|---|
| 0 | 只輸出清單；或已寫入且寫入後檢查通過（有「需要手動處理」時仍為 0，並列出） |
| 1 | `--yes` 但有衝突而未寫入；或寫入後檢查有問題 |
| 2 | 規範、lock 或範本設定錯誤；未核准；參數錯誤；寫入失敗已還原；工具內部例外 |

`new --list` 成功為 0；沒有任何範本時輸出「此專案沒有範本」，仍為 0。

### 輸出

文字輸出依序列出：範本與功能名稱、參數值、新增、修改、略過、需要手動處理、衝突、寫入結果、寫入後檢查（沿用 `formatText` 的問題格式）、`next`。

JSON（`--json`）：

```ts
interface NewReport {
  recipe: { id: string; name: string };
  name: string;
  params: Record<string, string | boolean>;
  create: string[];
  modify: Array<{ path: string; marker: string; text: string }>;
  skipped: Array<{ path: string; marker: string; reason: string }>;
  manual: Array<{ path: string; marker: string; text: string; reason: string }>;
  conflicts: string[];
  applied: boolean;
  check: CheckReport | null;     // 未寫入時為 null
  next: string[];
  errors: Array<{ path: string; message: string }>;  // 結束碼 2 時的設定或參數錯誤
}
```

`new --list --json` 輸出 `Array<{ id, name, description, params }>`，`params` 為範本宣告的參數定義。

## 3. 程式結構

`packages/studio-kit/src` 新增或擴充（除 `apply.ts` 與 `cli.ts` 外皆為純函式）：

| 檔案 | 責任 |
|---|---|
| `validation.ts`（擴充） | `recipeSchema`；`conventions.variables`；`lock.recipes` |
| `names.ts` | `nameVariants(name)`：五種寫法 |
| `template.ts` | `renderTemplate`、`placeholdersIn`、`evaluateWhen` |
| `insert.ts` | `planInsert({ text, marker, insert })` → 插入結果或略過／手動原因；保留換行 |
| `recipes.ts` | `loadRecipe`（輸入為讀檔函式）、`parseRecipeArgs`、`planRecipe` |
| `apply.ts` | `applyPlan({ root, plan })`：寫入與還原 |
| `new-report.ts` | `NewReport` 組成、文字輸出 |
| `lock.ts`（擴充） | `createLock` 與 `checkLock` 納入範本雜湊 |
| `engine.ts`（擴充） | 從檔案清單取出 `.studio/recipes/` 的檔案傳給 `checkLock` |
| `cli.ts`（擴充） | `new` 子指令、`lock` 讀取範本檔、說明文字 |

寫入後檢查直接呼叫既有 `checkProject`，不另寫檢查邏輯。

## 4. 範例範本與測試

範本先只放在測試用範例專案，驗證兩種技術棧：

- `tests/fixtures/studio-kit/nest-recipes/`：最小 NestJS 結構（`apps/api/src/app.module.ts` 含 `studio:module-imports`、`studio:module-list` 兩個標記與一個既有 `status` 模組）。`.studio/conventions.json` 包含：`apps/api/src/**/*.ts` kebab-case 與 `apps/web/src/components/**/*.tsx` PascalCase 命名；`apps/**/*.{ts,tsx}` 與 `tests/**/*.ts` 的 `@file` 檔頭；同範圍的 `: any` 與行尾空白禁止寫法；`api-controllers`（`apps/api/src/**/*.controller.ts`）不可引用 `api-repositories`（`**/*.repository.ts`）。範本：
  - `api-module`：controller、service、module，`withTests` 時加 service 測試，插入 AppModule 的 import 與模組清單。
  - `ui-component`：`apps/web/src/components/ui/{{name.pascal}}.tsx`，含 `@file` 檔頭與 props JSDoc。
- `tests/fixtures/studio-kit/aspnet-api/`（擴充）：`Program.cs` 加 `// studio:services` 標記；範本 `api-feature` 產生 `src/Api/Controllers/{{name.pascal}}Controller.cs` 與 `src/Application/{{name.pascal}}Service.cs`，命名空間使用 `{{project.rootNamespace}}`，並在 `Program.cs` 插入 `builder.Services.AddScoped<…>()`。

真正的 `blueprints/astro-nestjs` 轉為範本與加入插入標記屬於子專案 4，本子專案不修改藍圖。

| 測試檔 | 範圍 |
|---|---|
| `tests/studio-kit-names.test.ts` | 五種寫法、含數字段落、拒絕非 kebab-case 與超長名稱 |
| `tests/studio-kit-template.test.ts` | 佔位符替換、其他 `{{ }}` 原樣保留、未知佔位符偵測、三種 `when` |
| `tests/studio-kit-insert.test.ts` | 縮排、多行插入、冪等、標記前綴不誤中、找不到或重複標記、CRLF 檔 |
| `tests/studio-kit-recipes.test.ts` | `recipe.json` 驗證（含 JSON 路徑）、參數解析與錯誤、變更清單五種分類、渲染後路徑安全、同目標重複 |
| `tests/studio-kit-new-cli.test.ts` | 打包後實際執行：`--list`、預覽不寫入、`--yes` 寫入、衝突不寫入、範本被改時拒絕、lock 記錄範本、寫入失敗還原、寫入後檢查失敗回報、參數錯誤 |
| `tests/studio-kit-fixtures.test.ts`（擴充） | 兩個範例專案各執行一次 `new --yes`，產出通過該專案的 `studio check`，且重複執行插入為冪等 |

修改後須通過根目錄的 `npm run check`、`npm run build`、`npm test`。

## 不在本子專案範圍

- Studio 介面與後端修改、把藍圖 `generators` 轉成範本、在藍圖加入插入標記（子專案 4）。
- 把可用範本與參數寫入 AGENTS.md／CLAUDE.md（子專案 3）。
- 範本或規範版本升級（子專案 5）。
- 範本檔內的條件與迴圈語法、複數轉換。

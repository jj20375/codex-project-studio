/** @file conventions.json 與 lock.json 的 zod schema 及解析；所有外部設定都在這裡驗證，錯誤訊息附 JSON 路徑且不含檔案系統路徑。 */
import { z } from 'zod';

/** 引擎支援的規則代號，例外與輸出都使用這些值。 */
export const ruleIds = ['required', 'naming', 'headers', 'content', 'boundaries', 'fixed', 'lock', 'tsx-duplicate-ui', 'vue-duplicate-ui', 'sync', 'block-comments', 'ddl', 'file-length', 'deploy'] as const;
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
/** 專案變數與範本參數代號：小寫開頭的英數字，方便在佔位符與 camelCase 旗標間轉換。 */
const identifier = z.string().regex(/^[a-z][A-Za-z0-9]*$/, { error: '須為小寫開頭的英數字，例如 rootNamespace' });
/** 單行文字，不含換行與控制字元，避免插入程式碼時破壞結構。 */
const singleLine = z.string().min(1).max(200).refine(value => !/[\u0000-\u001f\u007f]/.test(value), { error: '不可含換行或控制字元' });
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
  /** 只在這個路徑存在時執行；可勾選模組（例如檔案服務）的檢查寫在基礎規範裡，沒勾選的專案自動略過。 */
  when: projectPath.optional(),
});

const duplicateUiSchema = z.strictObject({
  include: z.array(projectPath).min(1).max(32),
  minRepeats: z.number().int().min(2).max(10).default(3),
});

/** 區塊註解檢查：只需要指定檢查哪些 TS／JS／Vue 檔案。 */
const blockCommentsSchema = z.strictObject({ include: z.array(projectPath).min(1).max(32) });

/** 單檔行數檢查：超過上限只警告，不影響結束碼；上限預設 1000 行。 */
const fileLengthSchema = z.strictObject({
  include: z.array(projectPath).min(1).max(32),
  maxLines: z.number().int().min(100).max(100000).default(1000),
});

/** 資料庫結構檢查：指定 SQL 檔與 EF Core migration 的位置。 */
const ddlSchema = z.strictObject({
  include: z.array(projectPath).min(1).max(32),
  /** SQL 檔的資料庫語法；省略時依檔案內容判斷（反引號為 MariaDB、COMMENT ON 為 PostgreSQL、sp_addextendedproperty 為 SQL Server）。 */
  dialect: z.enum(['mariadb', 'postgresql', 'sqlserver']).optional(),
});

/** 部署資料夾檢查：dir 為部署資料夾，scripts 為必須同時有 .sh 與 .ps1 的腳本名稱，environments 為必須附 .env.<環境>.example 的環境。 */
const deploySchema = z.strictObject({
  dir: projectPath.default('deploy'),
  scripts: z.array(slug).max(32).default([]),
  environments: z.array(slug).max(8).default([]),
});

const exceptionSchema = z.strictObject({
  rule: z.enum(ruleIds).refine(rule => rule !== 'lock', { error: '規範檔修改只能由負責人重新執行 studio lock，不能以例外略過' }),
  path: projectPath.refine(path => !/[*?[\]{}]/.test(path), { error: '例外須指定完整路徑，不接受 glob' }),
  reason: z.string().min(5).max(240),
  approvedBy: z.string().min(1).max(80),
});

/** 資料庫的表名與欄位名：snake_case，與能力目錄的命名規範一致。 */
const snakeName = z.string().max(64).regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/, { error: '資料表與欄位名稱須為 snake_case' });
/** 標準資料表的一個欄位；型別與程式語言無關，由各藍圖的檢查對應到自己的型別。 */
const dataColumnSchema = z.strictObject({
  name: snakeName,
  type: z.enum(['bigint', 'int', 'string', 'bool', 'datetime', 'date', 'time', 'decimal', 'uuid', 'json']),
  nullable: z.boolean().optional(),
  comment: z.string().min(1).max(240),
});
/** 能力附帶的標準資料表；extend 代表為其他能力的表補欄位。 */
const dataTableSchema = z.strictObject({
  name: snakeName,
  comment: z.string().min(1).max(120),
  extend: z.boolean().optional(),
  columns: z.array(dataColumnSchema).min(1).max(64),
  unique: z.array(z.array(snakeName).min(1).max(8)).max(16).optional(),
});

/** 一項開發準則：由藍圖依所選能力寫入，sync 會輸出到 AGENTS.md「開發準則」段落。 */
const guidelineSchema = z.strictObject({
  id: slug,
  name: z.string().min(1).max(80),
  rules: z.array(z.string().min(1).max(600)).max(20).default([]),
  verification: z.array(z.string().min(1).max(240)).max(10).default([]),
  dataModel: z.array(dataTableSchema).max(32).optional(),
});

/** conventions.json 的完整格式；欄位語意見設計文件第 2 節。 */
export const conventionsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  name: slug,
  version: z.string().regex(/^\d+\.\d+\.\d+$/, { error: '版本須為 X.Y.Z' }),
  description: z.string().max(240).optional(),
  guidelines: z.array(guidelineSchema).max(32).default([]),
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
  adapters: z
    .strictObject({
      'tsx-duplicate-ui': duplicateUiSchema.optional(),
      'vue-duplicate-ui': duplicateUiSchema.optional(),
      'block-comments': blockCommentsSchema.optional(),
      ddl: ddlSchema.optional(),
      'file-length': fileLengthSchema.optional(),
      deploy: deploySchema.optional(),
    })
    .default({}),
  exceptions: z.array(exceptionSchema).max(256).default([]),
  variables: z.record(identifier, singleLine).default({}),
  sync: z
    .strictObject({
      agents: z.boolean().default(true),
      claude: z.boolean().default(true),
      claudeHooks: z.boolean().default(true),
      gitHook: z.boolean().default(true),
    })
    .optional(),
});

const sha256 = z.string().regex(/^[a-f0-9]{64}$/, { error: '須為 sha256 十六進位字串' });

/** .studio/lock.json 的格式。 */
export const lockSchema = z.strictObject({
  schemaVersion: z.literal(1),
  tool: z.string().min(1).max(40),
  lockedAt: z.iso.datetime(),
  conventions: sha256,
  fixed: z.record(projectPath, sha256).default({}),
  recipes: z.record(projectPath, sha256).default({}),
});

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
  inserts: z
    .array(
      z.strictObject({
        target: pathTemplate,
        marker: z.string().regex(markerPattern, { error: '標記須為 studio:小寫英數字與連字號' }),
        text: z.string().min(1).max(4000),
        when: whenSchema.optional(),
      }),
    )
    .max(32)
    .default([]),
  next: z.array(z.string().min(1).max(240)).max(16).default([]),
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
/** 重複 UI 選配檢查設定；TSX 與 Vue 兩種檢查格式相同。 */
export type DuplicateUiAdapter = NonNullable<Conventions['adapters']['tsx-duplicate-ui']>;
/** 區塊註解檢查設定。 */
export type BlockCommentsAdapter = NonNullable<Conventions['adapters']['block-comments']>;
/** 資料庫結構檢查設定。 */
export type DdlAdapter = NonNullable<Conventions['adapters']['ddl']>;
/** 單檔行數檢查設定。 */
export type FileLengthAdapter = NonNullable<Conventions['adapters']['file-length']>;
/** 部署資料夾檢查的設定。 */
export type DeployAdapter = NonNullable<Conventions['adapters']['deploy']>;
/** 驗證後的 lock。 */
export type Lock = z.output<typeof lockSchema>;
/** 已啟用的 sync 設定。 */
export type SyncSettings = NonNullable<Conventions['sync']>;
/** 驗證後的範本。 */
export type Recipe = z.output<typeof recipeSchema>;
/** 單一範本參數定義。 */
export type RecipeParam = Recipe['params'][string];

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
  if (Object.hasOwn(conventions.variables, 'name')) errors.push({ path: 'variables.name', message: 'name 為保留字，{{project.name}} 固定是規範名稱' });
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

/** 檢查 zod 無法單欄表達的範本關聯：參數數量、保留字、enum 預設值。 @param recipe 已通過 schema 的範本。 @returns 設定錯誤。 */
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
    value = JSON.parse(text.replace(/^﻿/, ''));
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

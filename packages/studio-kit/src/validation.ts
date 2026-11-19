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

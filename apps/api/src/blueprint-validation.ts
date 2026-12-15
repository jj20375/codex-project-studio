/** @file 驗證藍圖宣告（studio-kit 格式）與路徑，避免用範本讀寫專案範圍外的檔案，並拒絕由系統產生的保留路徑。 */
import { z } from 'zod';
import { catalog, codeLayers } from './capability-catalog';

/** 一個版本所含文字檔（基礎骨架加全部模組）的總大小；runner 的 RPC 上限（apps/runner/src/main.ts）保留 JSON 編碼空間，主機檔案服務與 runner 的建置上限須一致。 */
export const blueprintByteLimit = 4 * 1024 * 1024;
/** 一個版本最多的來源檔數（基礎骨架加全部模組，不含 architecture.blueprint.json）；主機檔案服務一次讀取時另含宣告檔。 */
export const blueprintFileLimit = 599;
/** 架構藍圖的來源檔名。 */
export const blueprintManifest = 'architecture.blueprint.json';
/** 環境變數範例檔：.env.example 或依命名規範的 .env.<模式>-<應用>.local.example、.env.<環境>.example；只有範例可以匯入，真正的 .env 檔一律拒絕。 @param name 檔名。 @returns 是否為範例檔。 */
export function envExample(name: string) {
  return /^\.env(?:\.[a-z0-9-]+)*\.example$/i.test(name);
}
/** 只接受可攜的相對路徑，排除相依套件、建置產物與常見憑證。 */
export function safeBlueprintPath(path: string) {
  return path.length <= 240 && path.split('/').every(part =>
    /^[a-zA-Z0-9._-]+$/.test(part) && part !== '.' && part !== '..' &&
    !/^(?:node_modules|dist|build|\.git|\.runtime|\.astro|\.venv|\.ssh|\.aws|\.netrc|credentials)$/i.test(part) &&
    (!/^\.env(?:\.|$)/i.test(part) || envExample(part)) &&
    !/\.(?:pem|key|p12|pfx)$/i.test(part) &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) && !part.endsWith('.'),
  );
}
const path = z.string().refine(safeBlueprintPath, '請使用安全的相對路徑');
/** 由 runner 建案時產生、不可由藍圖提供的 .studio 路徑；以小寫比對，避免大小寫變體繞過。 @param path 藍圖內的相對路徑。 @returns 是否為保留路徑。 */
export function reservedStudioPath(path: string) {
  const lower = path.toLowerCase();
  return lower === '.studio/lock.json' || lower === '.studio/studio.mjs' || lower === '.studio/hooks' || lower.startsWith('.studio/hooks/');
}
/** 藍圖內可列入的來源檔：不可是藍圖宣告本身（頂層），也不可是系統產生的 .studio 檔案。 */
const source = path
  .refine(value => value.split('/')[0].toLowerCase() !== blueprintManifest, '此檔名由系統保留')
  .refine(value => !reservedStudioPath(value), '此檔案由系統產生，不可列入藍圖');
/** 小寫英數與連字號的識別字，用於模組、功能範本與專案代號。 */
export const slug = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(64);
const version = z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/, '版本格式須為 X.Y.Z');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
/** 藍圖必須自帶的專案規範檔，由 studio 讀取。 */
export const conventionsPath = '.studio/conventions.json';

/** 藍圖宣告基礎骨架檔案、可勾選模組的檔案與試建的準備指令；規範本身寫在 .studio/conventions.json，不在宣告內。 */
export const blueprintSchema = z.object({
  version,
  files: z.array(source).min(1).max(240).refine(files => files.includes(conventionsPath), `必須包含 ${conventionsPath}`),
  /** 範本所含的分層；純前端或純後端範本只列一層，另一層專屬的能力就不提供。省略代表前後端都有。 */
  layers: z.array(z.enum(['backend', 'frontend'])).min(1).max(2).refine(layers => new Set(layers).size === layers.length, '分層不可重複').optional(),
  /** 骨架已內建、建立專案時一律包含的能力代號（例如登入與權限）；發布時強制為必要，並標為可建立。 */
  baseline: z.array(slug).max(30).refine(ids => new Set(ids).size === ids.length, '內建能力不可重複').optional(),
  modules: z.record(slug, z.object({ version, files: z.array(source).min(1).max(80) }).strict()).default({}),
  /** 發布前試建的設定：setup 是在沙盒內執行檢查指令前要先跑的準備指令（例如安裝前端套件），依序執行。 */
  verify: z.object({ setup: z.array(z.string().trim().min(1).max(500)).max(8).default([]) }).strict().optional(),
}).strict();

/** 已通過驗證的藍圖規格。 */
export type BlueprintManifest = z.infer<typeof blueprintSchema>;
/**
 * 檢查藍圖宣告的內建能力與分層是否合理：內建能力須是目錄中的模組、部署或交付項目，且不可同時列為選配模組；
 * 內建能力與模組都必須適用於範本所含的分層（例如純前端範本不能內建只屬於後端的能力）。
 * @param manifest 已通過格式驗證的藍圖宣告。
 * @returns 使用者看得懂的問題；沒有問題時為 undefined。
 */
export function blueprintScopeProblem(manifest: BlueprintManifest): string | undefined {
  const layers = manifest.layers ?? codeLayers;
  for (const id of manifest.baseline ?? []) {
    const item = catalog.find(row => row.id === id);
    if (!item || !['modules', 'database', 'topology', 'delivery'].includes(item.group)) return `內建能力「${id}」須是能力目錄中的模組、資料庫、部署或交付代號`;
    if (manifest.modules[id]) return `「${item.name}」已列為內建能力，不可再列為選配模組`;
  }
  for (const id of [...(manifest.baseline ?? []), ...Object.keys(manifest.modules)]) {
    const item = catalog.find(row => row.id === id);
    if (item?.appliesTo && !layers.includes(item.appliesTo)) return `「${item.name}」只適用於${item.appliesTo === 'backend' ? '後端' : '前端'}，此範本沒有這一層`;
  }
  return undefined;
}

/** 發布時確認預覽過的內容版本。 */
export const publishBlueprintInput = z.object({ digest }).strict();
/** 建立專案時鎖定版本與專案代號。 */
export const blueprintProjectInput = z.object({ version, name: slug }).strict();
/** 與當前鎖定版本比較的新版編號。 */
export const blueprintVersionInput = version;

/** @file 驗證藍圖宣告（studio-kit 格式）與路徑，避免用範本讀寫專案範圍外的檔案，並拒絕由系統產生的保留路徑。 */
import { z } from 'zod';

/** 一個版本所含文字檔的總大小，保留內部 RPC 的編碼空間。 */
export const blueprintByteLimit = 640 * 1024;
/** 架構藍圖的來源檔名。 */
export const blueprintManifest = 'architecture.blueprint.json';
/** 只接受可攜的相對路徑，排除相依套件、建置產物與常見憑證。 */
export function safeBlueprintPath(path: string) {
  return path.length <= 240 && path.split('/').every(part =>
    /^[a-zA-Z0-9._-]+$/.test(part) && part !== '.' && part !== '..' &&
    !/^(?:node_modules|dist|build|\.git|\.runtime|\.astro|\.venv|\.ssh|\.aws|\.netrc|credentials)$/i.test(part) &&
    (!/^\.env(?:\.|$)/i.test(part) || part === '.env.example') &&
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
  files: z.array(source).min(1).max(120).refine(files => files.includes(conventionsPath), `必須包含 ${conventionsPath}`),
  modules: z.record(slug, z.object({ version, files: z.array(source).min(1).max(60) }).strict()).default({}),
  /** 發布前試建的設定：setup 是在沙盒內執行檢查指令前要先跑的準備指令（例如安裝前端套件），依序執行。 */
  verify: z.object({ setup: z.array(z.string().trim().min(1).max(500)).max(8).default([]) }).strict().optional(),
}).strict();

/** 已通過驗證的藍圖規格。 */
export type BlueprintManifest = z.infer<typeof blueprintSchema>;
/** 發布時確認預覽過的內容版本。 */
export const publishBlueprintInput = z.object({ digest }).strict();
/** 建立專案時鎖定版本與專案代號。 */
export const blueprintProjectInput = z.object({ version, name: slug }).strict();
/** 與當前鎖定版本比較的新版編號。 */
export const blueprintVersionInput = version;

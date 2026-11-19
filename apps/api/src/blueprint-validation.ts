/** @file 驗證藍圖、產生參數及路徑，避免用範本讀寫專案範圍外的檔案。 */
import { z } from 'zod';

/** 一個版本所含文字檔的總大小，保留內部 RPC 的編碼空間。 */
export const blueprintByteLimit = 640 * 1024;
/** 架構藍圖的來源檔名。 */
export const blueprintManifest = 'architecture.blueprint.json';
/** 寫入專案並隨匯出保留的版本紀錄。 */
export const blueprintLock = 'architecture.lock.json';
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
const source = path.refine(value => ![blueprintManifest, blueprintLock].includes(value.split('/')[0].toLowerCase()), '此檔名由系統保留');
const slug = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(64);
const version = z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/, '版本格式須為 X.Y.Z');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const pattern = z.string().min(1).max(180).regex(/^[a-zA-Z0-9._/*?@-]+$/);
const namingStyle = z.enum(['kebab-case', 'PascalCase', 'camelCase']);
const ruleId = z.enum(['structure', 'naming', 'comments', 'style', 'boundaries', 'duplication']);

/** 藍圖標明來源檔、模組、產生器、檢查規則與團隊核准的例外。 */
export const blueprintSchema = z.object({
  version,
  files: z.array(source).min(1).max(120).refine(files => files.includes('AGENTS.md'), '必須包含 AGENTS.md'),
  modules: z.record(slug, z.object({ version, files: z.array(source).min(1).max(60) }).strict()).default({}),
  generators: z.array(z.object({
    id: slug,
    label: z.string().trim().min(1).max(80),
    files: z.array(z.object({
      source,
      target: z.string().refine(value => safeBlueprintPath(value.replaceAll('{{featureName}}', 'sample-feature').replaceAll('{{FeatureName}}', 'SampleFeature')), '功能檔案的目的路徑無效'),
    }).strict()).min(1).max(24),
  }).strict()).max(20).default([]),
  rules: z.object({
    directories: z.array(path).max(64).default([]),
    fixedFiles: z.array(source).max(32).default([]),
    naming: z.array(z.object({ include: pattern, style: namingStyle }).strict()).max(32).default([]),
    comments: z.array(pattern).max(32).default([]),
    style: z.array(pattern).max(32).default([]),
    boundaries: z.array(z.object({ from: pattern, forbid: pattern }).strict()).max(32).default([]),
    /** 檢查重複 UI 的 JSX/TSX 檔案範圍，以及同一結構出現幾次就提示抽成元件。 */
    duplication: z.object({
      include: z.array(pattern).max(32).default([]),
      minRepeats: z.number().int().min(2).max(10).default(3),
    }).strict().default({ include: [], minRepeats: 3 }),
  }).strict(),
  exceptions: z.array(z.object({
    rule: ruleId, path, reason: z.string().trim().min(5).max(240), approvedBy: z.string().trim().min(1).max(80),
  }).strict()).max(64).default([]),
}).strict();

/** 已通過驗證的藍圖規格。 */
export type BlueprintManifest = z.infer<typeof blueprintSchema>;
/** 發布時確認預覽過的內容版本。 */
export const publishBlueprintInput = z.object({ digest }).strict();
/** 建立專案時鎖定版本與專案代號。 */
export const blueprintProjectInput = z.object({ version, name: slug }).strict();
/** 產生功能時以檔案清單的指紋綁定確認。 */
export const blueprintFeatureInput = z.object({ generator: slug, name: slug, digest: digest.optional() }).strict();
/** 與當前鎖定版本比較的新版編號。 */
export const blueprintVersionInput = version;

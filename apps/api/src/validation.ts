/** @file 對 HTTP、模型工具輸入與附件清單使用相同驗證規則，避免前端限制被繞過。 */
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { blueprintProjectInput, blueprintVersionInput, slug } from './blueprint-validation';
/** 所有 session 與附件 ID 採 UUID，拒絕路徑字元。 */
export const identifier = z.uuid();
/** 顯示模型必須由官方 model/list 再次驗證。 */
export const sessionInput = z.object({ title: z.string().trim().min(1).max(100), model: z.string().min(1).max(100), effort: z.string().min(1).max(20) }).strict();
/** 能力代號是目錄中的穩定 kebab-case 名稱；是否存在於目錄由相依解析判斷。 */
export const capabilityId = z.string().regex(/^[a-z][a-z0-9-]{1,40}$/, '無效的能力代號');
/** 使用者明確勾選的能力；重複代號視為無效。 */
export const capabilitySelection = z.array(capabilityId).max(50).refine(ids => new Set(ids).size === ids.length, '能力代號不可重複');
/** 範本對能力的覆寫設定：必要、預設啟用、選配或不提供。 */
export const capabilityLevels = z.record(capabilityId, z.enum(['required', 'default', 'optional', 'off'])).refine(value => Object.keys(value).length <= 50, '能力設定數量超過限制');
/** 建立前預覽相依解析的輸入。 */
export const resolveInput = z.object({ selected: capabilitySelection }).strict();
/** 匯出位置由主機選擇，新資料夾名稱與主機服務使用相同規則。 */
export const exportInput = z.object({ parent: z.string().min(1).max(1000), name: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, '專案資料夾名稱只能使用小寫英數、點、底線與連字號') }).strict();
/** 建立聊天時可選擇範本與能力；更新聊天仍使用 sessionInput，不能改變範本或能力。 */
export const createSessionInput = z.object({ ...sessionInput.shape, templateId: identifier.optional(), capabilities: capabilitySelection.optional(), blueprint: blueprintProjectInput.extend({ digest: z.string().regex(/^[a-f0-9]{64}$/) }).optional(), destination: exportInput.optional() }).strict();
/** 以功能範本新增功能：範本代號與功能名稱為 slug，參數鍵為 camelCase、值為短字串或是非值（細節由 runner 依範本宣告再驗證），digest 綁定使用者預覽過的檔案清單。 */
export const blueprintFeatureInput = z.object({
  recipe: slug,
  name: slug,
  params: z.record(z.string().regex(/^[a-z][A-Za-z0-9]*$/), z.union([z.string().max(200), z.boolean()])).default({}),
  digest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();
/** 升級到藍圖新版：目標版本與（套用時）使用者確認過的預覽指紋。 */
export const blueprintUpgradeInput = z.object({ version: blueprintVersionInput, digest: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
/** 範本排除樣式只允許範本內的相對路徑。 */
export const excludePattern = z.string().trim().min(1).max(200).refine(value => !value.startsWith('/') && !value.includes('\\') && !value.split('/').includes('..'), '排除樣式必須是範本內的相對路徑');
export const templateInput = z.object({ name: z.string().trim().min(1).max(100), description: z.string().trim().max(2000).default(''), path: z.string().min(1).max(1000), excludes: z.array(excludePattern).max(100).default([]), capabilities: capabilityLevels.default({}) }).strict();
/** 清理僅接受使用者先前檢視的內容指紋。 */
export const cleanupInput = z.object({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
/** 每個 turn 限十個附件，重複 ID 視為無效。 */
export const jobInput = z.object({ prompt: z.string().trim().min(1).max(100_000), featureId: identifier.optional(), attachments: z.array(identifier).max(10).refine(ids => new Set(ids).size === ids.length).default([]) }).strict();
export const featureInput = z.object({ name: z.string().trim().min(1).max(100), prompt: z.string().trim().min(1).max(30_000) }).strict();
/** 排程由 agent 提案、使用者確認後啟用；所有時間均為含時區 ISO。 */
export const scheduleInput = z.object({ title: z.string().trim().min(1).max(100), prompt: z.string().trim().min(1).max(30_000), runAt: z.iso.datetime({ offset: true }), intervalMinutes: z.number().int().min(5).max(525600).nullable().default(null) }).strict();
/** 將 Zod 錯誤轉成穩定且可供 UI 顯示的業務錯誤。 @param input schema 及資料。 @returns 驗證後資料。 */
export function parse<T>({ schema, value }: { schema: z.ZodType<T>; value: unknown }): T {
  /** 統一驗證外部輸入，不洩漏完整 request。 */
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException({ message: result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('；'), errorCode: 'INVALID_INPUT' });
  return result.data;
}

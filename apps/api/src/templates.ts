/** @file 專案範本的保存與查詢；範本路徑一律經主機服務確認實際位置與 AGENTS.md。 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Template, type SessionSelection } from './db';
import { catalog, catalogVersion, defaultSelection, effectiveCatalog, levelProblems, resolveSelection, type Capability } from './capability-catalog';
import { localFiles } from './local-files';
import { identifier, parse, resolveInput, templateInput } from './validation';

/** 依名稱排序，供管理頁與新聊天選擇。 @returns 所有範本。 */
export async function listTemplates() { return Template.findAll({ order: [['name', 'ASC']] }); }
/** 新增或更新範本；要求根目錄有 AGENTS.md，確保新專案有可沿用的規範。 @param input 選填識別碼與表單資料。 @returns 範本。 */
export async function saveTemplate({ id, value }: { id?: string; value: unknown }) {
  const input = parse({ schema: templateInput, value });
  /** 由主機服務解析 symlink 與尾斜線，保存實際路徑。 */
  const inspected = await localFiles<{ root: string; hasAgents: boolean }>({ method: 'inspect', input: { path: input.path } });
  if (!inspected.hasAgents) throw new BadRequestException('範本根目錄缺少 AGENTS.md，請先撰寫開發規範');
  /** 能力設定必須能被目錄解析，否則之後無法從此範本建立專案。 */
  const problems = levelProblems(input.capabilities);
  if (problems.length) throw new BadRequestException(problems.join('；'));
  const fields = { name: input.name, description: input.description, root: inspected.root, excludes: input.excludes, capabilities: input.capabilities };
  if (!id) return Template.create({ id: randomUUID(), ...fields, version: 1 });
  const template = await findTemplate(id);
  /** 只有能力設定改變才算新版本；已建立的聊天保留當時的快照。 */
  const changed = stableJson(template.capabilities) !== stableJson(input.capabilities);
  return template.update({ ...fields, version: template.version + (changed ? 1 : 0) });
}
/** @param id 範本識別碼。 @returns 範本；不存在時回應 404。 */
export async function findTemplate(id: string) {
  parse({ schema: identifier, value: id });
  const template = await Template.findByPk(id);
  if (!template) throw new NotFoundException('找不到範本');
  return template;
}
/** 以固定鍵順序序列化，比較能力設定是否實際改變。 @param value 能力設定。 @returns 可比較的字串。 */
function stableJson(value: Record<string, string>) { return JSON.stringify(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))); }
/** 完整能力目錄，供範本管理頁設定每項能力。 @returns 目錄版本與項目。 */
export function capabilityCatalog() { return { version: catalogVersion, items: catalog }; }
/** 此範本實際提供的能力與預設勾選，供建立畫面顯示。 @param id 範本識別碼。 @returns 版本、項目與預設代號。 */
export async function templateCapabilities(id: string) {
  const template = await findTemplate(id);
  return { catalogVersion, templateVersion: template.version, items: effectiveCatalog(template.capabilities), defaults: defaultSelection(template.capabilities) };
}
/** 建立前預覽連帶選取與衝突；不寫入任何資料。 @param input 範本識別碼與勾選內容。 @returns 解析結果。 */
export async function previewSelection({ id, value }: { id: string; value: unknown }) {
  const template = await findTemplate(id);
  return resolveSelection({ selected: parse({ schema: resolveInput, value }).selected, levels: template.capabilities });
}
/** 建立聊天時重新解析勾選內容並產生快照；有未提供或互斥的能力就拒絕，不依賴前端的停用狀態。 @param input 範本與勾選代號，省略代號時採範本預設。 @returns 寫入聊天的快照。 */
export function selectionSnapshot({ template, selected, published }: {
  template: Template; selected?: string[]; published?: { items: Capability[]; catalogVersion: string; templateVersion: number };
}): SessionSelection {
  const levels = template.capabilities;
  const defaults = published ? published.items.filter(item => item.level !== 'optional').map(item => item.id) : defaultSelection(levels);
  const result = resolveSelection({ selected: selected ?? defaults, levels, items: published?.items });
  /** 錯誤訊息使用顯示名稱；不在目錄的代號只能顯示代號本身。 */
  const label = (id: string) => catalog.find(item => item.id === id)?.name ?? id;
  if (result.unavailable.length) throw new BadRequestException(`此範本未提供這些能力或其依賴：${result.unavailable.map(label).join('、')}`);
  if (result.conflicts.length) throw new BadRequestException(`這些能力不能同時啟用，請取消其中一項：${result.conflicts.map(pair => `${label(pair.id)}／${label(pair.with)}`).join('；')}`);
  return { catalogVersion: published?.catalogVersion ?? catalogVersion, templateVersion: published?.templateVersion ?? template.version, capabilities: result.capabilities };
}

/** @file 專案範本的保存與查詢；範本路徑一律經主機服務確認實際位置與 AGENTS.md。 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Template } from './db';
import { localFiles } from './local-files';
import { identifier, parse, templateInput } from './validation';

/** 依名稱排序，供管理頁與新聊天選擇。 @returns 所有範本。 */
export async function listTemplates() { return Template.findAll({ order: [['name', 'ASC']] }); }
/** 新增或更新範本；要求根目錄有 AGENTS.md，確保新專案有可沿用的規範。 @param input 選填識別碼與表單資料。 @returns 範本。 */
export async function saveTemplate({ id, value }: { id?: string; value: unknown }) {
  const input = parse({ schema: templateInput, value });
  /** 由主機服務解析 symlink 與尾斜線，保存實際路徑。 */
  const inspected = await localFiles<{ root: string; hasAgents: boolean }>({ method: 'inspect', input: { path: input.path } });
  if (!inspected.hasAgents) throw new BadRequestException('範本根目錄缺少 AGENTS.md，請先撰寫開發規範');
  const fields = { name: input.name, description: input.description, root: inspected.root, excludes: input.excludes };
  if (!id) return Template.create({ id: randomUUID(), ...fields });
  const template = await findTemplate(id);
  return template.update(fields);
}
/** @param id 範本識別碼。 @returns 範本；不存在時回應 404。 */
export async function findTemplate(id: string) {
  parse({ schema: identifier, value: id });
  const template = await Template.findByPk(id);
  if (!template) throw new NotFoundException('找不到範本');
  return template;
}

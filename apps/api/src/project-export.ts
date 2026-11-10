/** @file 將工作區 project/ 分段寫入主機的新資料夾；只由擁有者的 HTTP 請求觸發，模型工具無法呼叫。 */
import { BadRequestException } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from './config';
import { localFiles } from './local-files';
import { collectProjectFiles } from './project-files';
import { exportInput, parse } from './validation';

/** 每段原始資料 768 KiB，base64 後仍低於主機服務的 2 MiB 請求上限。 */
const chunkSize = 768 * 1024;

/** @param input 已確認存在的聊天與匯出表單。 @returns 主機服務的匯出紀錄。 */
export async function exportProject({ sessionId, value }: { sessionId: string; value: unknown }) {
  const input = parse({ schema: exportInput, value });
  const source = resolve(config.WORKSPACE_DIR, sessionId, 'project');
  const files = await collectProjectFiles(source);
  if (!files.length) throw new BadRequestException('工作區沒有 project/ 目錄或目錄是空的');
  const record = await localFiles<{ id: string }>({ method: 'exportStart', input: { sessionId, parent: input.parent, name: input.name } });
  try {
    for (const file of files) {
      const data = await readFile(resolve(source, file.path));
      /** 空檔案也要送一次，才會在主機建立檔案。 */
      for (let offset = 0; offset < Math.max(data.length, 1); offset += chunkSize) {
        await localFiles({ method: 'exportFile', input: { sessionId, exportId: record.id, path: file.path, data: data.subarray(offset, offset + chunkSize).toString('base64'), append: offset > 0 } });
      }
    }
    return await localFiles<{ root: string; files: number; state: string }>({ method: 'exportFinish', input: { sessionId, exportId: record.id, failed: false } });
  } catch (error) {
    await localFiles({ method: 'exportFinish', input: { sessionId, exportId: record.id, failed: true } }).catch(() => undefined);
    throw error;
  }
}

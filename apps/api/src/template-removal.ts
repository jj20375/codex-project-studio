/** @file 刪除範本：以藍圖建立的專案升級與比較版本需要已發布版本，有這類專案時拒絕；舊式參考範本建立的聊天改為一般聊天保留，並中斷對範本資料夾的唯讀連接。 */
import { ConflictException } from '@nestjs/common';
import { rm } from 'node:fs/promises';
import { releasesDirectory } from './blueprints';
import { Session, database } from './db';
import { localFiles } from './local-files';
import { findTemplate } from './templates';

/** 刪除結果，供畫面說明影響範圍。 */
export interface TemplateRemoval {
  /** 被改成一般聊天的數量；這些聊天的訊息與工作區檔案都保留。 */ detached: number;
}

/**
 * 刪除範本與其已發布的藍圖版本。順序：先確認沒有藍圖專案、再中斷範本資料夾連接，最後在同一個交易內把聊天改成一般聊天並刪除範本；
 * 本機檔案服務離線時在動到資料庫之前就失敗，不會留下仍連著範本資料夾的一般聊天。
 * @param id 範本識別碼。
 * @returns 影響範圍。
 */
export async function deleteTemplate(id: string): Promise<TemplateRemoval> {
  const template = await findTemplate(id);
  const sessions = await Session.findAll({ where: { templateId: template.id } });
  /** 鎖定藍圖版本的專案：升級、比較版本與功能範本都要讀已發布版本，刪了就無法維護。 */
  const managed = sessions.filter(session => session.selection?.blueprint);
  if (managed.length) throw new ConflictException(`有 ${managed.length} 個專案以這個範本的藍圖建立，升級與比較版本需要它，不能刪除`);
  for (const session of sessions) {
    const connections = await localFiles<Array<{ id: string; root: string }>>({ method: 'connections', input: { sessionId: session.id } });
    for (const connection of connections.filter(row => row.root === template.root)) {
      await localFiles({ method: 'disconnect', input: { sessionId: session.id, connectionId: connection.id } });
    }
  }
  await database.transaction(async transaction => {
    for (const session of sessions) await session.update({ templateId: null, selection: null }, { transaction });
    await template.destroy({ transaction });
  });
  // 範本紀錄已刪除，版本檔只是殘留資料；刪除失敗不影響結果，下次以同一識別碼也不會再建立
  await rm(releasesDirectory(template.id), { recursive: true, force: true }).catch(() => undefined);
  return { detached: sessions.length };
}

/** @file 找出藍圖版本落後的專案：比較每個專案建案快照的版本與其範本最新的已發布版本；只讀取資料庫與發布資料夾的檔名，不呼叫 runner、不修改任何資料。 */
import { Session, Template } from './db';
import { latestBlueprintVersion } from './blueprints';
import { compareVersions } from './project-blueprints';

/** 一個可以升級的專案。 */
export interface OutdatedProject {
  /** 專案所屬聊天的識別碼。 */ sessionId: string;
  /** 聊天標題，供清單顯示。 */ title: string;
  /** 建立專案的範本識別碼。 */ templateId: string;
  /** 範本名稱；範本已被刪除時為空字串。 */ templateName: string;
  /** 專案目前鎖定的藍圖版本。 */ current: string;
  /** 範本最新的已發布版本。 */ latest: string;
}

/** 純函式：由專案、範本名稱與各範本最新版本找出落後的專案，依範本名稱、標題排序。 @param input 專案快照、範本名稱與最新版本。 @returns 落後的專案。 */
export function outdatedProjects({ sessions, templateNames, latest }: {
  sessions: ReadonlyArray<{ id: string; title: string; templateId: string | null; blueprintVersion: string | null }>;
  templateNames: ReadonlyMap<string, string>;
  latest: ReadonlyMap<string, string>;
}): OutdatedProject[] {
  const result: OutdatedProject[] = [];
  for (const session of sessions) {
    if (!session.templateId || !session.blueprintVersion) continue;
    const newest = latest.get(session.templateId);
    if (!newest || compareVersions({ left: newest, right: session.blueprintVersion }) <= 0) continue;
    result.push({ sessionId: session.id, title: session.title, templateId: session.templateId, templateName: templateNames.get(session.templateId) ?? '', current: session.blueprintVersion, latest: newest });
  }
  return result.sort((a, b) => a.templateName.localeCompare(b.templateName, 'zh-Hant') || a.title.localeCompare(b.title, 'zh-Hant') || a.sessionId.localeCompare(b.sessionId));
}

/** 列出所有可升級的專案：每個範本只查一次最新版本；範本的發布資料讀取失敗時略過該範本，不讓整份清單失敗。 @returns 落後的專案清單。 */
export async function listOutdatedProjects(): Promise<{ outdated: OutdatedProject[] }> {
  const sessions = (await Session.findAll({ attributes: ['id', 'title', 'templateId', 'selection'] }))
    .map(session => ({ id: session.id, title: session.title, templateId: session.templateId, blueprintVersion: session.selection?.blueprint?.version ?? null }))
    .filter(session => session.templateId && session.blueprintVersion);
  const templateIds = [...new Set(sessions.map(session => session.templateId!))];
  const templates = await Template.findAll({ attributes: ['id', 'name'] });
  const latest = new Map<string, string>();
  for (const id of templateIds) {
    try {
      const version = await latestBlueprintVersion(id);
      if (version) latest.set(id, version);
    } catch { /* 某個範本的發布資料讀不到時，只是不提示該範本的專案 */ }
  }
  return { outdated: outdatedProjects({ sessions, templateNames: new Map(templates.map(template => [template.id, template.name])), latest }) };
}

/** @file 「藍圖有新版」提示的純邏輯：依聊天、依範本整理落後專案，並產生發布後與標記用的文字；不連線。 */
import type { OutdatedProject } from './api';

/** 以聊天識別碼索引落後的專案，供側邊欄快速查詢。 @param outdated 伺服器回傳的落後專案（尚未載入時為 undefined）。 @returns 聊天識別碼對專案。 */
export function outdatedBySession(outdated: OutdatedProject[] | undefined): Map<string, OutdatedProject> {
  return new Map((outdated ?? []).map(item => [item.sessionId, item]));
}

/** 取出某個範本建立的落後專案，保留原順序。 @param input 落後專案與範本識別碼。 @returns 該範本的落後專案。 */
export function outdatedForTemplate({ outdated, templateId }: { outdated: OutdatedProject[] | undefined; templateId: string }): OutdatedProject[] {
  return (outdated ?? []).filter(item => item.templateId === templateId);
}

/** 批次預覽結果的鍵：同一個專案對不同目標版本的預覽結果不能互相沿用。 @param project 落後的專案。 @returns 例如「<聊天識別碼>@2.1.0」。 */
export function previewKey(project: OutdatedProject): string {
  return `${project.sessionId}@${project.latest}`;
}

/** 側邊欄標記的提示文字。 @param project 落後的專案。 @returns 例如「有新版藍圖 2.1.0（目前 2.0.0）」。 */
export function updateBadgeTitle(project: OutdatedProject): string {
  return `有新版藍圖 ${project.latest}（目前 ${project.current}）`;
}

/** 發布新版後的提示：告知有幾個專案可以升級。 @param input 剛發布的版本與該範本落後專案的數量。 @returns 提示文字。 */
export function publishNotice({ version, count }: { version: string; count: number }): string {
  return count > 0 ? `已發布 ${version}。有 ${count} 個專案可以升級，請到各專案的「架構藍圖」預覽並確認升級。` : `已發布 ${version}。目前沒有落後的專案。`;
}

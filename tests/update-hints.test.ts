/** @file 驗證「藍圖有新版」提示的純邏輯：依聊天與依範本整理落後專案、標記與發布後的提示文字。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OutdatedProject } from '../apps/web/src/components/api';
import { outdatedBySession, outdatedForTemplate, previewKey, publishNotice, updateBadgeTitle } from '../apps/web/src/components/updateHints';

/** 建立測試用的落後專案。 @param patch 要覆蓋的欄位。 @returns 專案。 */
function project(patch: Partial<OutdatedProject>): OutdatedProject {
  return { sessionId: 's1', title: '專案', templateId: 't1', templateName: '範本', current: '2.0.0', latest: '2.1.0', ...patch };
}

test('outdatedBySession：以聊天識別碼索引；尚未載入時為空', () => {
  const map = outdatedBySession([project({ sessionId: 'a' }), project({ sessionId: 'b', latest: '3.0.0' })]);
  assert.equal(map.size, 2);
  assert.equal(map.get('b')?.latest, '3.0.0');
  assert.equal(map.get('x'), undefined);
  assert.equal(outdatedBySession(undefined).size, 0);
});

test('outdatedForTemplate：只留該範本的專案並保留順序', () => {
  const list = [project({ sessionId: 'a', templateId: 't1' }), project({ sessionId: 'b', templateId: 't2' }), project({ sessionId: 'c', templateId: 't1' })];
  assert.deepEqual(outdatedForTemplate({ outdated: list, templateId: 't1' }).map(item => item.sessionId), ['a', 'c']);
  assert.deepEqual(outdatedForTemplate({ outdated: list, templateId: 'none' }), []);
  assert.deepEqual(outdatedForTemplate({ outdated: undefined, templateId: 't1' }), []);
});

test('updateBadgeTitle 與 publishNotice：文字包含新舊版本與專案數量', () => {
  assert.equal(updateBadgeTitle(project({})), '有新版藍圖 2.1.0（目前 2.0.0）');
  assert.match(publishNotice({ version: '2.1.0', count: 3 }), /已發布 2\.1\.0。有 3 個專案可以升級/);
  assert.equal(publishNotice({ version: '2.1.0', count: 0 }), '已發布 2.1.0。目前沒有落後的專案。');
});

test('previewKey：同一專案對不同目標版本的預覽結果不會互相沿用', () => {
  assert.equal(previewKey(project({ sessionId: 'a', latest: '2.1.0' })), 'a@2.1.0');
  assert.notEqual(previewKey(project({ sessionId: 'a', latest: '2.1.0' })), previewKey(project({ sessionId: 'a', latest: '2.2.0' })));
});

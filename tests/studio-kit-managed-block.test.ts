/** @file 驗證管理區塊：新建、插在開頭、替換、已是最新、不成對或多組標記、舊版開始標記、CRLF。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyManagedBlock, blockBegin, blockEnd, blockIsCurrent, renderBlock } from '../packages/studio-kit/src/managed-block';

const block = renderBlock('內容 A');

test('檔案不存在時新建，空檔或沒有標記時插在開頭並保留手寫內容', () => {
  assert.equal(block, `${blockBegin}\n內容 A\n${blockEnd}`);
  assert.deepEqual(applyManagedBlock({ text: null, body: '內容 A' }), { status: 'create', text: `${block}\n` });
  assert.deepEqual(applyManagedBlock({ text: '', body: '內容 A' }), { status: 'update', text: `${block}\n` });
  assert.deepEqual(applyManagedBlock({ text: '# 手寫\n內容\n', body: '內容 A' }), { status: 'update', text: `${block}\n\n# 手寫\n內容\n` });
});

test('已有區塊時只替換區塊，內容相同時回報已是最新且原文不變', () => {
  const original = `# 手寫\n\n${renderBlock('舊內容')}\n\n## 其他\n`;
  assert.deepEqual(applyManagedBlock({ text: original, body: '內容 A' }), { status: 'update', text: `# 手寫\n\n${block}\n\n## 其他\n` });
  const current = `# 手寫\n\n${block}\n`;
  assert.deepEqual(applyManagedBlock({ text: current, body: '內容 A' }), { status: 'unchanged', text: current });
  assert.equal(blockIsCurrent({ text: current, body: '內容 A' }), true);
  assert.equal(blockIsCurrent({ text: original, body: '內容 A' }), false);
  assert.equal(blockIsCurrent({ text: null, body: '內容 A' }), false);
});

test('舊版開始標記也視為區塊並更新成新標記', () => {
  const old = '<!-- studio:begin 舊版說明 -->\n舊\n<!-- studio:end -->\n';
  assert.deepEqual(applyManagedBlock({ text: old, body: '內容 A' }), { status: 'update', text: `${block}\n` });
});

test('標記不成對或出現多組時交給手動處理', () => {
  for (const text of [`${blockBegin}\n沒有結尾\n`, `沒有開頭\n${blockEnd}\n`, `${block}\n${block}\n`, `${blockEnd}\n${blockBegin}\n`]) {
    const result = applyManagedBlock({ text, body: '內容 A' });
    assert.equal(result.status, 'manual', text);
  }
});

test('CRLF 檔案沿用 CRLF，比較時視同 LF', () => {
  const crlf = `# 手寫\r\n${renderBlock('舊').replace(/\n/g, '\r\n')}\r\n`;
  assert.deepEqual(applyManagedBlock({ text: crlf, body: '內容 A' }), { status: 'update', text: `# 手寫\r\n${block.replace(/\n/g, '\r\n')}\r\n` });
  const same = `${block.replace(/\n/g, '\r\n')}\r\n`;
  assert.equal(applyManagedBlock({ text: same, body: '內容 A' }).status, 'unchanged');
});

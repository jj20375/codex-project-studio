/** @file 驗證 sync 設定、sync 規則代號與 Claude Code hook 輸入的解析。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ruleOrder } from '../packages/studio-kit/src/engine';
import { ruleLabels } from '../packages/studio-kit/src/report';
import { parseClaudeHookInput, parseConventions } from '../packages/studio-kit/src/validation';

/** 最小合法規範。 */
const base = { schemaVersion: 1, name: 'demo', version: '1.0.0' };
/** 以 JSON 字串解析規範。 @param value 規範內容。 @returns 解析結果。 */
const parse = (value: unknown) => parseConventions(JSON.stringify(value));

test('sync 欄位選填；宣告 {} 時四項預設開啟，可個別關閉，未知欄位是錯誤', () => {
  assert.equal(parse(base).value?.sync, undefined);
  assert.deepEqual(parse({ ...base, sync: {} }).value?.sync, { agents: true, claude: true, claudeHooks: true, gitHook: true });
  assert.deepEqual(parse({ ...base, sync: { claude: false } }).value?.sync, { agents: true, claude: false, claudeHooks: true, gitHook: true });
  assert.ok(parse({ ...base, sync: { bogus: true } }).errors.some(error => error.path.startsWith('sync')));
});

test('例外可以核准 sync 規則', () => {
  const { errors } = parse({ ...base, exceptions: [{ rule: 'sync', path: 'AGENTS.md', reason: '暫時手寫維護', approvedBy: '工程主管' }] });
  assert.deepEqual(errors, []);
});

test('Claude Code hook 輸入只取需要的欄位，格式錯誤回傳 null', () => {
  assert.deepEqual(
    parseClaudeHookInput('{"cwd":"/p","session_id":"s","tool_input":{"file_path":"a.ts","content":"x"}}'),
    { cwd: '/p', tool_input: { file_path: 'a.ts' } },
  );
  assert.deepEqual(parseClaudeHookInput('{"stop_hook_active":true}'), { stop_hook_active: true });
  assert.equal(parseClaudeHookInput('not json'), null);
  assert.equal(parseClaudeHookInput('[]'), null);
  assert.equal(parseClaudeHookInput('{"stop_hook_active":"yes"}'), null);
});

test('規則標籤與輸出順序包含 sync，排在 lock 之後', () => {
  assert.equal(ruleLabels.sync, 'AI 規則同步');
  assert.equal(ruleOrder.indexOf('sync'), 1);
});

/** @file 驗證 Claude Code hook 設定的新建、合併（保留其他設定與使用者 hook）、冪等、無法解析時交給手動，以及 pre-commit 腳本內容。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeSettingsIsCurrent, mergeClaudeSettings, postEditCommand, stopCommand, studioHookEntries } from '../packages/studio-kit/src/claude-settings';
import { preCommitPath, preCommitScript, studioHooksPath } from '../packages/studio-kit/src/git-hook';

/** 取出成功結果的文字。 @param result 合併結果。 @returns 文字。 */
const textOf = (result: ReturnType<typeof mergeClaudeSettings>) => ('text' in result ? result.text : '');

test('hook 指令使用 CLAUDE_PROJECT_DIR，不存在時新建', () => {
  assert.equal(postEditCommand, 'node "$CLAUDE_PROJECT_DIR/.studio/studio.mjs" hook claude-post-edit');
  assert.equal(stopCommand, 'node "$CLAUDE_PROJECT_DIR/.studio/studio.mjs" hook claude-stop');
  const created = mergeClaudeSettings(null);
  assert.equal(created.status, 'create');
  const entries = studioHookEntries();
  assert.deepEqual(JSON.parse(textOf(created)), { hooks: { PostToolUse: [entries.PostToolUse], Stop: [entries.Stop] } });
  assert.ok(textOf(created).endsWith('}\n'));
});

test('合併時保留其他設定與使用者 hook，替換舊的 studio 項目；再合併一次為已是最新', () => {
  const existing = JSON.stringify({
    permissions: { allow: ['Bash(npm test)'] },
    hooks: {
      PostToolUse: [
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] },
        { matcher: 'Edit', hooks: [{ type: 'command', command: 'node .studio/studio.mjs hook claude-post-edit' }] },
      ],
      Notification: [{ hooks: [{ type: 'command', command: 'say done' }] }],
    },
  }, null, 2);
  const merged = mergeClaudeSettings(existing);
  assert.equal(merged.status, 'update');
  const value = JSON.parse(textOf(merged));
  assert.deepEqual(Object.keys(value), ['permissions', 'hooks']);
  assert.deepEqual(value.hooks.PostToolUse.map((entry: { matcher: string }) => entry.matcher), ['Bash', 'Edit|Write|MultiEdit']);
  assert.deepEqual(value.hooks.Notification, [{ hooks: [{ type: 'command', command: 'say done' }] }]);
  assert.equal(value.hooks.Stop.length, 1);
  assert.deepEqual(mergeClaudeSettings(textOf(merged)), { status: 'unchanged', text: textOf(merged) });
  const reformatted = JSON.stringify(value, null, 4);
  assert.deepEqual(mergeClaudeSettings(reformatted), { status: 'unchanged', text: reformatted });
});

test('無法解析、根不是物件、hooks 或事件格式錯誤時交給手動處理', () => {
  for (const text of ['{', '[]', '{"hooks":[]}', '{"hooks":{"Stop":{}}}']) assert.equal(mergeClaudeSettings(text).status, 'manual', text);
});

test('判斷 studio hook 設定是否為最新', () => {
  const current = textOf(mergeClaudeSettings(null));
  assert.equal(claudeSettingsIsCurrent(current), true);
  assert.equal(claudeSettingsIsCurrent(null), false);
  assert.equal(claudeSettingsIsCurrent('{'), false);
  assert.equal(claudeSettingsIsCurrent('{"hooks":{}}'), false);
  const duplicated = JSON.parse(current);
  duplicated.hooks.Stop.push(duplicated.hooks.Stop[0]);
  assert.equal(claudeSettingsIsCurrent(JSON.stringify(duplicated)), false);
});

test('pre-commit 腳本檢查暫存區', () => {
  assert.equal(preCommitPath, '.studio/hooks/pre-commit');
  assert.equal(studioHooksPath, '.studio/hooks');
  assert.ok(preCommitScript.startsWith('#!/bin/sh\n'));
  assert.ok(preCommitScript.endsWith('exec node .studio/studio.mjs check --staged\n'));
});

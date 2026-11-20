/** @file 驗證 sync 變更清單（各目標狀態、開關、hooksPath 各情況、保留手寫內容）與過期偵測，以及引擎的 sync 規則。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkProject } from '../packages/studio-kit/src/engine';
import { createLock } from '../packages/studio-kit/src/lock';
import { planSync, syncFindings, type HooksPathState } from '../packages/studio-kit/src/sync';
import { parseConventions, type Conventions } from '../packages/studio-kit/src/validation';

/** 解析測試用規範。 @param value 規範欄位。 @returns 規範。 */
const conventionsOf = (value: Record<string, unknown>) => parseConventions(JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', ...value })).value as Conventions;
/** 以 Map 提供檔案文字。 @param files 路徑與內容。 @returns readText。 */
const reader = (files: Map<string, string>) => (path: string) => files.get(path) ?? null;
const unset: HooksPathState = { kind: 'unset' };

test('規範沒有 sync 時不產生任何內容', () => {
  assert.equal(planSync({ conventions: conventionsOf({}), recipes: [], readText: () => null, hooksPath: unset }), null);
  assert.deepEqual(syncFindings({ conventions: conventionsOf({}), recipes: [], readText: () => null }), []);
});

test('全新專案：四個檔案新增、hooksPath 將設定；套用後再算一次全部已是最新', () => {
  const conventions = conventionsOf({ sync: {} });
  const plan = planSync({ conventions, recipes: [], readText: () => null, hooksPath: unset });
  assert.ok(plan);
  assert.deepEqual(plan.targets.map(item => [item.target, item.path, item.status]), [
    ['agents', 'AGENTS.md', 'create'],
    ['claude', 'CLAUDE.md', 'create'],
    ['claudeHooks', '.claude/settings.json', 'create'],
    ['gitHook', '.studio/hooks/pre-commit', 'create'],
    ['hooksPath', 'git config core.hooksPath', 'create'],
  ]);
  assert.deepEqual(plan.create.map(file => file.path), ['AGENTS.md', 'CLAUDE.md', '.claude/settings.json', '.studio/hooks/pre-commit']);
  assert.deepEqual(plan.edits, []);
  const files = new Map(plan.create.map(file => [file.path, file.text]));
  const again = planSync({ conventions, recipes: [], readText: reader(files), hooksPath: { kind: 'value', value: '.studio/hooks' } });
  assert.deepEqual(again?.targets.map(item => item.status), ['unchanged', 'unchanged', 'unchanged', 'unchanged', 'unchanged']);
  assert.deepEqual(syncFindings({ conventions, recipes: [], readText: reader(files) }), []);
});

test('個別關閉、保留手寫內容、hooksPath 的其他情況', () => {
  const partial = planSync({ conventions: conventionsOf({ sync: { claude: false, gitHook: false } }), recipes: [], readText: () => null, hooksPath: unset });
  assert.deepEqual(partial?.targets.map(item => item.target), ['agents', 'claudeHooks']);

  const conventions = conventionsOf({ sync: {} });
  const handwritten = new Map([['AGENTS.md', '# 團隊說明\n']]);
  const plan = planSync({ conventions, recipes: [], readText: reader(handwritten), hooksPath: { kind: 'value', value: '.husky' } });
  assert.equal(plan?.targets[0].status, 'update');
  assert.equal(plan?.edits[0].path, 'AGENTS.md');
  assert.ok(plan?.edits[0].after.endsWith('\n\n# 團隊說明\n'));
  const hooksPath = plan?.targets.find(item => item.target === 'hooksPath');
  assert.equal(hooksPath?.status, 'manual');
  assert.match(hooksPath?.reason ?? '', /\.husky.*check --staged/);
  assert.equal(planSync({ conventions, recipes: [], readText: () => null, hooksPath: { kind: 'no-git' } })?.targets.at(-1)?.status, 'skipped');
  assert.equal(planSync({ conventions, recipes: [], readText: () => null, hooksPath: { kind: 'not-top-level' } })?.targets.at(-1)?.status, 'manual');
});

test('unusable 回報原因的路徑改為手動處理，不產生新增或修改', () => {
  const conventions = conventionsOf({ sync: {} });
  const plan = planSync({ conventions, recipes: [], readText: () => null, hooksPath: unset, unusable: path => (path === 'AGENTS.md' || path === '.studio/hooks/pre-commit' ? '不是一般檔案' : null) });
  assert.deepEqual(plan?.targets.map(item => [item.target, item.status, item.reason]), [
    ['agents', 'manual', '不是一般檔案'], ['claude', 'create', undefined], ['claudeHooks', 'create', undefined], ['gitHook', 'manual', '不是一般檔案'], ['hooksPath', 'create', undefined],
  ]);
  assert.deepEqual(plan?.create.map(file => file.path), ['CLAUDE.md', '.claude/settings.json']);
  assert.deepEqual(plan?.edits, []);
});

test('過期偵測列出每個過期的目標', () => {
  const conventions = conventionsOf({ sync: {} });
  assert.deepEqual(syncFindings({ conventions, recipes: [], readText: () => null }).map(finding => [finding.rule, finding.path]), [
    ['sync', 'AGENTS.md'], ['sync', 'CLAUDE.md'], ['sync', '.claude/settings.json'], ['sync', '.studio/hooks/pre-commit'],
  ]);
});

test('引擎在規範宣告 sync 時加入 sync 規則，排在 lock 之後', () => {
  const conventionsText = JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', sync: { claude: false, claudeHooks: false, gitHook: false } });
  const lockText = JSON.stringify(createLock({ conventionsText, fixedTexts: {}, tool: 'test', now: new Date(0) }));
  const files: Record<string, string> = {};
  const read = (path: string) => (path in files ? { text: files[path] } : { skip: '無法讀取' });
  const stale = checkProject({ conventionsText, lockText, files: Object.keys(files), read, changed: null });
  assert.deepEqual(stale.findings.map(finding => [finding.rule, finding.path]), [['sync', 'AGENTS.md']]);
  assert.deepEqual(stale.skipped, []);
  const plan = planSync({ conventions: conventionsOf({ sync: { claude: false, claudeHooks: false, gitHook: false } }), recipes: [], readText: () => null, hooksPath: unset });
  files['AGENTS.md'] = plan?.create[0].text ?? '';
  assert.deepEqual(checkProject({ conventionsText, lockText, files: Object.keys(files), read, changed: [] }).findings, []);
});

test('引擎直接讀取 sync 目標：不在列檔清單也能比對，讀不到不進略過清單', () => {
  const settings = { claude: false, claudeHooks: false, gitHook: false };
  const conventionsText = JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', sync: settings });
  const lockText = JSON.stringify(createLock({ conventionsText, fixedTexts: {}, tool: 'test', now: new Date(0) }));
  const current = planSync({ conventions: conventionsOf({ sync: settings }), recipes: [], readText: () => null, hooksPath: unset })?.create[0].text ?? '';
  /** 目標不在 files（例如被 .gitignore 排除），但讀得到最新內容。 */
  const unlisted = checkProject({ conventionsText, lockText, files: [], read: path => (path === 'AGENTS.md' ? { text: current } : { skip: '無法讀取' }), changed: null });
  assert.deepEqual(unlisted.findings, []);
  assert.deepEqual(unlisted.skipped, []);
  /** 讀取回報略過時視為過期，且不加入略過清單。 */
  const unreadable = checkProject({ conventionsText, lockText, files: ['AGENTS.md'], read: () => ({ skip: '檔案過大' }), changed: null });
  assert.deepEqual(unreadable.findings.map(finding => [finding.rule, finding.path]), [['sync', 'AGENTS.md']]);
  assert.deepEqual(unreadable.skipped, []);
});

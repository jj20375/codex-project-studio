/** @file 驗證 sync 變更清單（各目標狀態、開關、hooksPath 各情況、保留手寫內容、符號連結與 CRLF）與過期偵測，以及引擎的 sync 規則。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkProject } from '../packages/studio-kit/src/engine';
import { createLock } from '../packages/studio-kit/src/lock';
import { planSync, syncFindings, type HooksPathState, type SyncTargetInfo } from '../packages/studio-kit/src/sync';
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

test('既有 hook 的說明：.git/hooks 是符號連結時改述，不帶 linked 時維持原文', () => {
  const conventions = conventionsOf({ sync: {} });
  /** 取出 hooksPath 目標的說明。 @param hooksPath hooksPath 狀態。 @returns 目標。 */
  const hooksTarget = (hooksPath: HooksPathState) => planSync({ conventions, recipes: [], readText: () => null, hooksPath })?.targets.find(item => item.target === 'hooksPath');
  const empty = hooksTarget({ kind: 'existing-hooks', hooks: [], linked: true });
  assert.equal(empty?.status, 'manual');
  assert.ok(empty?.reason?.startsWith('.git/hooks 是符號連結；設定 core.hooksPath 會停用它們。'), empty?.reason);
  const named = hooksTarget({ kind: 'existing-hooks', hooks: ['pre-commit'], linked: true });
  assert.equal(named?.status, 'manual');
  assert.match(named?.reason ?? '', /\.git\/hooks 是符號連結（含 pre-commit）/);
  const plain = hooksTarget({ kind: 'existing-hooks', hooks: ['pre-push', 'post-checkout'] });
  assert.ok(plain?.reason?.startsWith('.git/hooks 已有 pre-push、post-checkout；設定 core.hooksPath 會停用它們。'), plain?.reason);
});

/** 讓指定路徑回報「不是一般檔案」的 targetInfo。 @param paths 不可用的路徑。 @returns targetInfo。 */
const blockedAt = (...paths: string[]) => (path: string): SyncTargetInfo => ({ unusable: paths.includes(path) ? '是符號連結或非一般檔案' : null, linksToAgents: false });

test('targetInfo 回報不可用的路徑改為手動處理，不產生新增或修改，原因說明如何處理', () => {
  const conventions = conventionsOf({ sync: {} });
  const plan = planSync({ conventions, recipes: [], readText: () => null, hooksPath: unset, targetInfo: blockedAt('AGENTS.md', '.studio/hooks/pre-commit') });
  assert.deepEqual(plan?.targets.map(item => [item.target, item.status, item.reason]), [
    ['agents', 'manual', '是符號連結或非一般檔案，studio sync 無法管理；請改為一般檔案，或在 conventions.json 的 sync 關閉此項（例如 "agents": false）'],
    ['claude', 'create', undefined], ['claudeHooks', 'create', undefined],
    ['gitHook', 'manual', '是符號連結或非一般檔案，studio sync 無法管理；請改為一般檔案，或在 conventions.json 的 sync 關閉此項（例如 "gitHook": false）'],
    ['hooksPath', 'create', undefined],
  ]);
  assert.deepEqual(plan?.create.map(file => file.path), ['CLAUDE.md', '.claude/settings.json']);
  assert.deepEqual(plan?.edits, []);
});

test('過期偵測：不可用的目標回報可行的處理方式，不再要求執行 studio sync', () => {
  const conventions = conventionsOf({ sync: { claudeHooks: false, gitHook: false } });
  /** 符號連結的目標檔內容是最新的，也不能算通過，因為 sync 無法維護它。 */
  const findings = syncFindings({ conventions, recipes: [], readText: () => null, targetInfo: blockedAt('AGENTS.md') });
  assert.deepEqual(findings.map(finding => [finding.path, finding.message]), [
    ['AGENTS.md', 'AGENTS.md 是符號連結或非一般檔案，studio sync 無法管理；請改為一般檔案，或在 conventions.json 的 sync 關閉此項（例如 "agents": false）'],
    ['CLAUDE.md', 'studio 規範區塊已過期，請執行 studio sync'],
  ]);
});

test('CLAUDE.md 連結到 AGENTS.md 視為已滿足：sync 列為已是最新，check 不回報', () => {
  const conventions = conventionsOf({ sync: { claudeHooks: false, gitHook: false } });
  const agents = planSync({ conventions, recipes: [], readText: () => null, hooksPath: unset })?.create[0].text ?? '';
  const files = new Map([['AGENTS.md', agents], ['CLAUDE.md', agents]]);
  const targetInfo = (path: string): SyncTargetInfo => (path === 'CLAUDE.md' ? { unusable: '是符號連結或非一般檔案', linksToAgents: true } : { unusable: null, linksToAgents: false });
  const plan = planSync({ conventions, recipes: [], readText: reader(files), hooksPath: unset, targetInfo });
  assert.deepEqual(plan?.targets.map(item => [item.target, item.status, item.reason]), [['agents', 'unchanged', undefined], ['claude', 'unchanged', 'CLAUDE.md 連結到 AGENTS.md']]);
  assert.deepEqual([plan?.create, plan?.edits], [[], []]);
  assert.deepEqual(syncFindings({ conventions, recipes: [], readText: reader(files), targetInfo }), []);
});

test('pre-commit 逐位元組比對：CRLF 換行讓 shebang 失效，列為更新並回報過期', () => {
  const conventions = conventionsOf({ sync: { agents: false, claude: false, claudeHooks: false } });
  const script = planSync({ conventions, recipes: [], readText: () => null, hooksPath: unset })?.create[0].text ?? '';
  const crlf = new Map([['.studio/hooks/pre-commit', script.replace(/\n/g, '\r\n')]]);
  const plan = planSync({ conventions, recipes: [], readText: reader(crlf), hooksPath: unset });
  assert.equal(plan?.targets[0].status, 'update');
  assert.deepEqual(plan?.edits.map(edit => [edit.path, edit.after]), [['.studio/hooks/pre-commit', script]]);
  assert.deepEqual(syncFindings({ conventions, recipes: [], readText: reader(crlf) }).map(finding => finding.path), ['.studio/hooks/pre-commit']);
  assert.deepEqual(syncFindings({ conventions, recipes: [], readText: reader(new Map([['.studio/hooks/pre-commit', script]])) }), []);
});

test('.git/hooks 已有 hook 時不設定 core.hooksPath，改為手動處理並說明原因', () => {
  const conventions = conventionsOf({ sync: {} });
  const plan = planSync({ conventions, recipes: [], readText: () => null, hooksPath: { kind: 'existing-hooks', hooks: ['pre-push', 'post-checkout'] } });
  const hooksPath = plan?.targets.find(item => item.target === 'hooksPath');
  assert.equal(hooksPath?.status, 'manual');
  assert.equal(hooksPath?.reason, '.git/hooks 已有 pre-push、post-checkout；設定 core.hooksPath 會停用它們。請把這些 hook 複製到 .studio/hooks 後手動執行 git config core.hooksPath .studio/hooks，或在既有 pre-commit 加入 node .studio/studio.mjs check --staged');
});

test('過期偵測列出每個過期的目標', () => {
  const conventions = conventionsOf({ sync: {} });
  assert.deepEqual(syncFindings({ conventions, recipes: [], readText: () => null }).map(finding => [finding.rule, finding.path]), [
    ['sync', 'AGENTS.md'], ['sync', 'CLAUDE.md'], ['sync', '.claude/settings.json'], ['sync', '.studio/hooks/pre-commit'],
  ]);
});

test('過期偵測：修改 guidelines 後未重新 sync，check 回報 sync 規則問題', () => {
  const settings = { claude: false, claudeHooks: false, gitHook: false };
  const before = { schemaVersion: 1, name: 'demo', version: '1.0.0', sync: settings, guidelines: [{ id: 'naming-zh', name: '命名', rules: ['舊規則'] }] };
  const after = { ...before, guidelines: [{ id: 'naming-zh', name: '命名', rules: ['新規則'] }] };
  const synced = planSync({ conventions: conventionsOf(before), recipes: [], readText: () => null, hooksPath: unset })?.create[0].text ?? '';
  assert.match(synced, /### 開發準則/);
  const conventionsText = JSON.stringify(after);
  const lockText = JSON.stringify(createLock({ conventionsText, fixedTexts: {}, tool: 'test', now: new Date(0) }));
  const read = (path: string) => (path === 'AGENTS.md' ? { text: synced } : { skip: '無法讀取' });
  const stale = checkProject({ conventionsText, lockText, files: ['AGENTS.md'], read, changed: null });
  assert.deepEqual(stale.findings.map(finding => [finding.rule, finding.path]), [['sync', 'AGENTS.md']]);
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

test('引擎把 syncTargetInfo 交給 sync 規則：符號連結的目標即使內容最新也回報無法管理', () => {
  const settings = { claude: false, claudeHooks: false, gitHook: false };
  const conventionsText = JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', sync: settings });
  const lockText = JSON.stringify(createLock({ conventionsText, fixedTexts: {}, tool: 'test', now: new Date(0) }));
  const current = planSync({ conventions: conventionsOf({ sync: settings }), recipes: [], readText: () => null, hooksPath: unset })?.create[0].text ?? '';
  const result = checkProject({ conventionsText, lockText, files: [], read: () => ({ text: current }), changed: null, syncTargetInfo: blockedAt('AGENTS.md') });
  assert.deepEqual(result.findings.map(finding => [finding.rule, finding.path]), [['sync', 'AGENTS.md']]);
  assert.match(result.findings[0].message, /無法管理/);
});

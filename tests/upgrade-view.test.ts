/** @file 驗證藍圖升級畫面的純邏輯：版本比較、可升級版本、檔案分組、能否確認、規則欄位名稱與需手動處理的同步項目。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UpgradeFileChange, UpgradeReport, UpgradeResult } from '../apps/web/src/components/api';
import { canConfirmUpgrade, compareVersions, describeRuleChanges, describeSummary, groupFileChanges, manualSyncTargets, summarizePreview, upgradeTargets } from '../apps/web/src/components/upgradeView';

/** 建立測試用的升級結果。 @param patch 要覆蓋的報告欄位。 @returns 升級結果。 */
function result(patch: Partial<UpgradeReport> = {}): UpgradeResult {
  const report: UpgradeReport = {
    from: { name: 'p', version: '1.0.0' }, to: { name: 'p', version: '1.1.0' }, studio: { from: '1.0.0', to: '1.1.0' }, files: [],
    rules: { changed: [], guidelines: 'project', preserved: { exceptions: [], variables: [], ignore: [] }, addedVariables: [] },
    sync: [], ignored: [], notes: [], applied: false, check: null, errors: [], ...patch,
  };
  return { report, digest: 'a'.repeat(64), addedCapabilities: [], removedCapabilities: [] };
}

test('compareVersions：各段以數字比較，2.10.0 大於 2.9.0，相同為 0', () => {
  assert.ok(compareVersions({ left: '2.10.0', right: '2.9.0' }) > 0);
  assert.ok(compareVersions({ left: '1.0.0', right: '1.0.1' }) < 0);
  assert.ok(compareVersions({ left: '3.0.0', right: '2.99.99' }) > 0);
  assert.equal(compareVersions({ left: '1.2.3', right: '1.2.3' }), 0);
});

test('upgradeTargets：只留比目前新的版本，由新到舊；目前版本不列出；尚未載入時為空', () => {
  const versions = ['1.0.0', '2.9.0', '2.10.0', '1.5.0', '2.0.0'].map(version => ({ version }));
  assert.deepEqual(upgradeTargets({ versions, current: '2.0.0' }), ['2.10.0', '2.9.0']);
  assert.deepEqual(upgradeTargets({ versions, current: '2.10.0' }), []);
  assert.deepEqual(upgradeTargets({ versions: undefined, current: '1.0.0' }), []);
});

test('groupFileChanges：依動作分三組並保留原順序', () => {
  const file = (path: string, action: UpgradeFileChange['action']): UpgradeFileChange => ({ path, action, kind: 'recipe', sha256: null });
  const groups = groupFileChanges([file('b', 'create'), file('a', 'update'), file('c', 'create'), file('d', 'remove')]);
  assert.deepEqual(groups.create.map(item => item.path), ['b', 'c']);
  assert.deepEqual(groups.update.map(item => item.path), ['a']);
  assert.deepEqual(groups.remove.map(item => item.path), ['d']);
  assert.deepEqual(groupFileChanges([]), { create: [], update: [], remove: [] });
});

test('canConfirmUpgrade：沒有預覽、有錯誤、已寫入都不能確認，其餘可以', () => {
  assert.equal(canConfirmUpgrade(null), false);
  assert.equal(canConfirmUpgrade(result({ errors: [{ path: 'x', message: 'm' }] })), false);
  assert.equal(canConfirmUpgrade(result({ applied: true })), false);
  assert.equal(canConfirmUpgrade(result()), true);
});

test('describeRuleChanges：對應中文、未知欄位顯示原名、沒有變更為空字串', () => {
  assert.equal(describeRuleChanges(['naming', 'headers']), '命名、檔頭');
  assert.equal(describeRuleChanges(['guidelines', 'futureField']), '開發準則、futureField');
  assert.equal(describeRuleChanges([]), '');
});

test('manualSyncTargets：只回需要手動處理的項目，沒有原因時為空字串', () => {
  const report = result({ sync: [
    { target: 'agents', path: 'AGENTS.md', status: 'update' },
    { target: 'claude', path: 'CLAUDE.md', status: 'manual', reason: '是符號連結' },
    { target: 'gitHook', path: '.git/hooks', status: 'manual' },
    { target: 'claudeHooks', path: '.claude/settings.json', status: 'unchanged' },
  ] }).report;
  assert.deepEqual(manualSyncTargets(report), [{ path: 'CLAUDE.md', reason: '是符號連結' }, { path: '.git/hooks', reason: '' }]);
});

test('summarizePreview 與 describeSummary：錯誤、已是最新、將變更的檔案數、規則欄位與需手動處理項目', () => {
  const files: UpgradeFileChange[] = [{ path: 'a', action: 'update', kind: 'conventions', sha256: null }, { path: 'b', action: 'create', kind: 'recipe', sha256: null }];
  const withChanges = summarizePreview(result({ files, rules: { changed: ['naming', 'headers'], guidelines: 'project', preserved: { exceptions: [], variables: [], ignore: [] }, addedVariables: [] }, sync: [{ target: 'claude', path: 'CLAUDE.md', status: 'manual', reason: 'x' }] }));
  assert.deepEqual(withChanges, { files: 2, rules: '命名、檔頭', manual: 1, errors: 0 });
  assert.equal(describeSummary(withChanges), '將變更 2 個檔案；規則變更：命名、檔頭；1 項需手動處理');
  assert.equal(describeSummary(summarizePreview(result())), '已是最新，沒有需要變更的檔案');
  assert.equal(describeSummary(summarizePreview(result({ files, errors: [{ path: 'x', message: 'm' }, { path: 'y', message: 'n' }] }))), '有 2 個錯誤，目前無法升級');
  assert.equal(describeSummary({ files: 1, rules: '', manual: 0, errors: 0 }), '將變更 1 個檔案');
});

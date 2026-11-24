/** @file 驗證檢查引擎的串接：設定錯誤、lock、必要項目、例外與過期例外、--changed 範圍、ignore、.studio 排除、略過清單、排序與 TypeScript 注入。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { checkProject, type CheckInput } from '../packages/studio-kit/src/engine';
import { createLock } from '../packages/studio-kit/src/lock';

/** 以記憶體檔案執行引擎；預設附上與規範相符的 lock，測試只需描述規範與檔案。 */
function run({ conventions, files, changed = null, lock = true, loadTypeScript = () => ts, skipped }: {
  /** 規範欄位，會補上 schemaVersion、name、version。 */ conventions: Record<string, unknown>;
  /** 專案檔案路徑與內容；內容為 null 代表讀不到。 */ files: Record<string, string | null>;
  /** 變動檔案；null 為完整檢查。 */ changed?: string[] | null;
  /** true 依目前規範產生 lock，false 為沒有 lock，字串為 lock 原文。 */ lock?: boolean | string;
  /** TypeScript 載入函式。 */ loadTypeScript?: CheckInput['loadTypeScript'];
  /** 列檔階段已略過的檔案（符號連結、過大），不在 files 中。 */ skipped?: CheckInput['skipped'];
}) {
  const conventionsText = JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', ...conventions });
  const fixed = (conventions.fixed as string[] | undefined) ?? [];
  const fixedTexts = Object.fromEntries(fixed.filter(path => typeof files[path] === 'string').map(path => [path, files[path] as string]));
  const lockText = lock === true ? JSON.stringify(createLock({ conventionsText, fixedTexts, tool: 'test', now: new Date(0) })) : lock === false ? null : lock;
  return checkProject({
    conventionsText, lockText, files: Object.keys(files), skipped, changed, loadTypeScript,
    read: path => { const text = files[path]; return typeof text === 'string' ? { text } : { skip: '無法讀取' }; },
  });
}

test('規範設定錯誤時不做任何檢查', () => {
  const result = run({ conventions: { naming: [{ include: 'src/**' }] }, files: { 'src/Bad.ts': '' } });
  assert.equal(result.conventions, null);
  assert.deepEqual(result.configErrors.map(error => error.path), ['naming[0].style']);
  assert.deepEqual(result.findings, []);
});

test('lock 格式錯誤是設定錯誤；沒有 lock 是 lock 問題', () => {
  const invalid = run({ conventions: {}, files: {}, lock: '{}' });
  assert.ok(invalid.configErrors.length > 0);
  assert.ok(invalid.configErrors.every(error => error.path.startsWith('lock.json:')));
  assert.equal(invalid.conventions, null);
  assert.deepEqual(invalid.findings, []);
  assert.deepEqual(run({ conventions: {}, files: {}, lock: false }).findings.map(finding => finding.rule), ['lock']);
});

test('必要檔案須在清單中，必要資料夾須至少有一個檔案', () => {
  const result = run({ conventions: { required: { files: ['AGENTS.md', 'README.md'], directories: ['src', 'docs'] } }, files: { 'AGENTS.md': '', 'src/a.ts': '' } });
  assert.deepEqual(result.findings.map(finding => [finding.rule, finding.path]), [['required', 'README.md'], ['required', 'docs']]);
});

test('例外標為已核准且不計入失敗；沒有對應問題的例外列為過期', () => {
  const result = run({
    conventions: {
      naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }],
      exceptions: [
        { rule: 'naming', path: 'src/LegacyName.ts', reason: '沿用既有匯入路徑', approvedBy: '工程主管' },
        { rule: 'naming', path: 'src/removed.ts', reason: '檔案已經刪除了', approvedBy: '工程主管' },
      ],
    },
    files: { 'src/LegacyName.ts': '', 'src/OtherName.ts': '' },
  });
  assert.deepEqual(result.findings.map(finding => [finding.path, finding.exception?.approvedBy]), [['src/LegacyName.ts', '工程主管'], ['src/OtherName.ts', undefined]]);
  assert.deepEqual(result.staleExceptions, [{ rule: 'naming', path: 'src/removed.ts' }]);
  assert.equal(result.summary.failed, 1);
  assert.equal(result.summary.excepted, 1);
});

test('--changed 只檢查變動檔案的檔案層級規則，必要項目與 lock 仍全檢，不回報過期例外', () => {
  const result = run({
    conventions: {
      required: { files: ['AGENTS.md'] },
      naming: [{ include: 'src/**/*.ts', style: 'kebab-case' }],
      exceptions: [{ rule: 'naming', path: 'src/removed.ts', reason: '檔案已經刪除了', approvedBy: '工程主管' }],
    },
    files: { 'src/NewName.ts': '', 'src/OldName.ts': '' },
    changed: ['src/NewName.ts'],
  });
  assert.deepEqual(result.findings.map(finding => [finding.rule, finding.path]), [['required', 'AGENTS.md'], ['naming', 'src/NewName.ts']]);
  assert.deepEqual(result.staleExceptions, []);
});

test('ignore 與 .studio 底下的檔案不受檔案層級規則檢查', () => {
  const result = run({
    conventions: { ignore: ['vendor/**'], headers: [{ include: '**/*.mjs', pattern: '^/\\*\\* @file', message: '缺檔頭' }] },
    files: { 'vendor/lib.mjs': '', '.studio/studio.mjs': '', 'src/app.mjs': '' },
  });
  assert.deepEqual(result.findings.map(finding => finding.path), ['src/app.mjs']);
  assert.equal(result.summary.files, 1);
});

test('讀不到的檔案列入略過清單，不算失敗', () => {
  const result = run({ conventions: { headers: [{ include: '*.ts', pattern: '^x', message: '缺檔頭' }] }, files: { 'a.ts': null } });
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.skipped, [{ path: 'a.ts', reason: '無法讀取' }]);
  assert.equal(result.summary.skipped, 1);
});

test('問題依規則順序、路徑、行數排序', () => {
  const result = run({
    conventions: { required: { files: ['AGENTS.md'] }, naming: [{ include: '*.ts', style: 'kebab-case' }], content: [{ include: '*.ts', forbid: 'TODO', message: '移除 TODO' }] },
    files: { 'B.ts': 'TODO\nTODO\n', 'a.ts': 'TODO\n' },
    lock: false,
  });
  assert.deepEqual(result.findings.map(finding => `${finding.rule}:${finding.path}:${finding.line ?? ''}`), [
    'lock:.studio/lock.json:', 'required:AGENTS.md:', 'naming:B.ts:', 'content:B.ts:1', 'content:B.ts:2', 'content:a.ts:1',
  ]);
});

test('依賴檢查計入不支援的檔案數', () => {
  const result = run({
    conventions: {
      layers: { web: { include: 'web/**', description: '前端' }, api: { include: 'api/**', description: '後端' } },
      boundaries: [{ from: 'web', forbid: ['api'], message: '前端不可引用後端' }],
    },
    files: { 'web/App.vue': '', 'web/main.ts': "import '../api/db';\n", 'api/db.ts': '' },
  });
  assert.deepEqual(result.findings.map(finding => [finding.rule, finding.path, finding.line]), [['boundaries', 'web/main.ts', 1]]);
  assert.equal(result.summary.unsupportedImports, 1);
});

test('重複 UI 使用注入的 TypeScript；找不到時略過並留下說明', () => {
  const panel = '<section><h2>{title}</h2><p>{body}</p></section>';
  const files = { 'web/Summary.tsx': `export const S = () => <div>${panel}${panel}${panel}</div>;\n` };
  const conventions = { adapters: { 'tsx-duplicate-ui': { include: ['web/**/*.tsx'] } } };
  const directories: string[][] = [];
  const found = run({ conventions, files, loadTypeScript: list => { directories.push(list); return ts; } });
  assert.deepEqual(found.findings.map(finding => finding.rule), ['tsx-duplicate-ui']);
  assert.deepEqual(directories, [['.', 'web']]);
  const missing = run({ conventions, files, loadTypeScript: () => null });
  assert.deepEqual(missing.findings, []);
  assert.ok(missing.notes.some(note => note.includes('typescript')));
  assert.deepEqual(missing.skippedRules, ['tsx-duplicate-ui'], '沒有執行的規則要用結構化欄位回報，畫面不能把它顯示成通過');
  assert.deepEqual(found.skippedRules, []);
});

test('檢查沒有執行時，對應的例外不列為過期', () => {
  const exception = { rule: 'tsx-duplicate-ui', path: 'web/Summary.tsx', reason: '沿用既有版面結構', approvedBy: '工程主管' };
  const adapters = { 'tsx-duplicate-ui': { include: ['web/**/*.tsx'] } };
  const noTypeScript = run({ conventions: { adapters, exceptions: [exception] }, files: { 'web/Summary.tsx': 'export const S = () => <div />;\n' }, loadTypeScript: () => null });
  assert.deepEqual(noTypeScript.staleExceptions, []);
  const ran = run({ conventions: { adapters, exceptions: [exception] }, files: { 'web/Summary.tsx': 'export const S = () => <div />;\n' } });
  assert.deepEqual(ran.staleExceptions, [{ rule: 'tsx-duplicate-ui', path: 'web/Summary.tsx' }]);
  const unreadable = run({
    conventions: {
      headers: [{ include: '*.ts', pattern: '^x', message: '缺檔頭' }],
      exceptions: [{ rule: 'headers', path: 'a.ts', reason: '沿用既有檔案格式', approvedBy: '工程主管' }],
    },
    files: { 'a.ts': null },
  });
  assert.deepEqual(unreadable.staleExceptions, []);
});

test('列檔略過的檔案（符號連結、過大）仍算存在，不回報缺少必要檔案或資料夾', () => {
  const result = run({
    conventions: { required: { files: ['CLAUDE.md'], directories: ['docs'] } },
    files: { 'a.ts': '' },
    skipped: [{ path: 'CLAUDE.md', reason: '符號連結' }, { path: 'docs/big.txt', reason: '超過 1 MiB' }],
  });
  assert.deepEqual(result.findings, []);
});

test('固定檔被列檔略過時回報略過原因，而不是缺少固定檔', () => {
  const result = run({
    conventions: { fixed: ['big.lock'] },
    files: { 'a.ts': '' },
    skipped: [{ path: 'big.lock', reason: '超過 1 MiB' }],
  });
  assert.deepEqual(result.findings.map(finding => [finding.rule, finding.path, finding.message]), [['fixed', 'big.lock', '固定檔無法核對（超過 1 MiB）']]);
});

test('.studio 資料夾內的略過檔案不列入略過清單', () => {
  const result = run({ conventions: {}, files: { 'a.ts': '' }, skipped: [{ path: '.studio/link', reason: '符號連結' }, { path: 'b.ts', reason: '符號連結' }] });
  assert.deepEqual(result.skipped, [{ path: 'b.ts', reason: '符號連結' }]);
});

test('引擎把 .studio/recipes 的檔案交給 lock 比對', () => {
  const conventionsText = JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0' });
  const files: Record<string, string> = { '.studio/recipes/a/recipe.json': '{}' };
  const lockText = JSON.stringify(createLock({ conventionsText, fixedTexts: {}, recipeTexts: files, tool: 'test', now: new Date(0) }));
  const read = (path: string) => (path in files ? { text: files[path] } : { skip: '無法讀取' });
  assert.deepEqual(checkProject({ conventionsText, lockText, files: Object.keys(files), read, changed: null }).findings, []);
  files['.studio/recipes/a/recipe.json'] = '{"changed":true}';
  const result = checkProject({ conventionsText, lockText, files: Object.keys(files), read, changed: null });
  assert.deepEqual(result.findings.map(finding => [finding.rule, finding.path]), [['lock', '.studio/recipes/a/recipe.json']]);
});

test('範本不受 ignore 影響：lock 記錄的 .tpl 範本在 ignore 下仍與 check 一致', () => {
  const conventionsText = JSON.stringify({ schemaVersion: 1, name: 'demo', version: '1.0.0', ignore: ['**/*.tpl'] });
  const files: Record<string, string> = { '.studio/recipes/a/x.tpl': 'x\n' };
  const lockText = JSON.stringify(createLock({ conventionsText, fixedTexts: {}, recipeTexts: files, tool: 'test', now: new Date(0) }));
  const read = (path: string) => (path in files ? { text: files[path] } : { skip: '無法讀取' });
  assert.deepEqual(checkProject({ conventionsText, lockText, files: Object.keys(files), read, changed: null }).findings, []);
  files['.studio/recipes/a/x.tpl'] = 'changed\n';
  const result = checkProject({ conventionsText, lockText, files: Object.keys(files), read, changed: null });
  assert.deepEqual(result.findings.map(finding => [finding.rule, finding.path]), [['lock', '.studio/recipes/a/x.tpl']]);
});

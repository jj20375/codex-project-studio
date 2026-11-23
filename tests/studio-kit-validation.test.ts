/** @file 驗證 conventions.json 與 lock.json 的解析：合法範例補上預設值，常見錯誤一次列出並附 JSON 路徑。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConventions, parseLock } from '../packages/studio-kit/src/validation';

/** 最小合法規範，各測試在此基礎上加入錯誤。 */
const base = { schemaVersion: 1, name: 'demo', version: '1.0.0' };
/** 以 JSON 字串解析，模擬讀取 conventions.json。 @param value 規範內容。 @returns 解析結果。 */
const parse = (value: unknown) => parseConventions(JSON.stringify(value));

test('最小規範補上預設值', () => {
  const { value, errors } = parse(base);
  assert.deepEqual(errors, []);
  assert.deepEqual(value?.layers, {});
  assert.deepEqual(value?.required, { files: [], directories: [] });
  assert.deepEqual(value?.adapters, {});
  assert.deepEqual(value?.exceptions, []);
});

test('分層 include 可寫字串或陣列，一律轉成陣列；命名規則補上 target 與 stem 預設值', () => {
  const { value } = parse({
    ...base,
    layers: { web: { include: 'web/**', description: '前端' }, api: { include: ['api/**', 'shared/**'], description: '後端' } },
    naming: [{ include: 'src/**', style: 'kebab-case' }],
  });
  assert.deepEqual(value?.layers.web.include, ['web/**']);
  assert.deepEqual(value?.layers.api.include, ['api/**', 'shared/**']);
  assert.equal(value?.naming[0].target, 'file');
  assert.equal(value?.naming[0].stem, 'first-dot');
});

test('多個錯誤一次列出並附 JSON 路徑', () => {
  const { value, errors } = parse({
    ...base,
    naming: [{ include: 'src/**', style: 'kebab-case' }, { include: 'src/**', pattern: '(' }, { include: 'src/**' }],
    headers: [{ include: '../outside/**', pattern: '^a', message: '檔頭' }],
  });
  assert.equal(value, null);
  const paths = errors.map(error => error.path);
  assert.ok(paths.includes('naming[1].pattern'), paths.join());
  assert.ok(paths.includes('naming[2].style'), paths.join());
  assert.ok(paths.includes('headers[0].include'), paths.join());
});

test('缺少必要欄位與未知欄位都會回報', () => {
  const missing = parse({ schemaVersion: 1 }).errors.map(error => error.path);
  assert.ok(missing.includes('name') && missing.includes('version'), missing.join());
  const unknown = parse({ ...base, nmaing: [] }).errors;
  assert.ok(unknown.some(error => error.path === '(根)' && error.message.includes('nmaing')));
});

test('boundaries 引用未定義的分層、指令代號重複都是設定錯誤', () => {
  const { errors } = parse({
    ...base,
    layers: { web: { include: 'web/**', description: '前端' } },
    boundaries: [{ from: 'web', forbid: ['db'], message: '不可直接存取資料庫' }],
    commands: [{ id: 'build', name: '建置', run: 'npm run build' }, { id: 'build', name: '再建置', run: 'npm run build' }],
  });
  assert.deepEqual(errors.map(error => error.path), ['boundaries[0].forbid[0]', 'commands[1].id']);
});

test('未知的 schemaVersion 提示需要較新版工具；JSON 格式錯誤指向根節點', () => {
  const [version] = parse({ ...base, schemaVersion: 2 }).errors;
  assert.equal(version.path, 'schemaVersion');
  assert.match(version.message, /較新版 studio/);
  assert.deepEqual(parseConventions('{').errors, [{ path: '(根)', message: 'conventions.json 不是合法的 JSON' }]);
});

test('例外不可套用在 lock，也不接受 glob 路徑', () => {
  const { errors } = parse({
    ...base,
    exceptions: [
      { rule: 'lock', path: '.studio/conventions.json', reason: '暫時調整規範', approvedBy: '工程主管' },
      { rule: 'naming', path: 'src/*.ts', reason: '沿用既有命名', approvedBy: '工程主管' },
    ],
  });
  assert.deepEqual(errors.map(error => error.path), ['exceptions[0].rule', 'exceptions[1].path']);
});

test('lock.json 合法時解析成功，格式錯誤時路徑以 lock.json 開頭', () => {
  const hash = 'a'.repeat(64);
  const { value, errors } = parseLock(JSON.stringify({ schemaVersion: 1, tool: '1.0.0', lockedAt: '2026-11-19T00:00:00.000Z', conventions: hash, fixed: { '.editorconfig': hash } }));
  assert.deepEqual(errors, []);
  assert.equal(value?.fixed['.editorconfig'], hash);
  const broken = parseLock(JSON.stringify({ schemaVersion: 1 }));
  assert.equal(broken.value, null);
  assert.ok(broken.errors.every(error => error.path.startsWith('lock.json:')));
});

test('guidelines 預設為空陣列，合法項目通過並補上 rules、verification 預設值', () => {
  assert.deepEqual(parse(base).value?.guidelines, []);
  const { value, errors } = parse({ ...base, guidelines: [{ id: 'naming-zh', name: '繁體中文與檔案命名' }, { id: 'api', name: 'API', rules: ['一條規則'], verification: ['一項驗證'] }] });
  assert.deepEqual(errors, []);
  assert.deepEqual(value?.guidelines[0], { id: 'naming-zh', name: '繁體中文與檔案命名', rules: [], verification: [] });
  assert.deepEqual(value?.guidelines[1].rules, ['一條規則']);
});

test('guidelines 拒絕非 slug 的 id、超過 20 項的 rules 與未知欄位', () => {
  const guideline = { id: 'ok', name: '準則' };
  const paths = (value: unknown) => parse(value).errors.map(error => error.path);
  assert.ok(paths({ ...base, guidelines: [{ ...guideline, id: 'Bad_Id' }] }).includes('guidelines[0].id'));
  assert.ok(paths({ ...base, guidelines: [{ ...guideline, rules: Array.from({ length: 21 }, (_, index) => `規則 ${index}`) }] }).includes('guidelines[0].rules'));
  assert.ok(parse({ ...base, guidelines: [{ ...guideline, extra: 1 }] }).errors.length > 0);
  assert.equal(parse({ ...base, guidelines: [{ ...guideline, extra: 1 }] }).value, null);
});

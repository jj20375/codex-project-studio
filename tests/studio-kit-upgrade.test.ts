/** @file 驗證 studio upgrade 的純邏輯與來源讀取：版本比較、規範合併、範本差異、lock 計算、banner 解析、路徑驗證，以及來源與範本資料夾的安全讀取（符號連結、檔名、大小、深度與數量限制）。只操作暫存資料夾。 */
import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildStudio } from '../packages/studio-kit/build.mjs';
import { hashText } from '../packages/studio-kit/src/lock';
import {
  binaryVersion, canonicalJson, caseDuplicates, compareVersions, diffRecipes, isUpgradePath, isUpgradeSegment, mergeConventions, replacedFields, sameLock, unsafeKeyErrors, upgradeLock, upgradePathErrors,
} from '../packages/studio-kit/src/upgrade';
import { maxRecipeBytes, maxRecipeFiles, maxTreeErrors, readRecipeTree, readUpgradeSource } from '../packages/studio-kit/src/upgrade-source';

/** 測試結束時刪除的暫存資料夾。 */
const temps: string[] = [];
after(() => { for (const path of temps) rmSync(path, { recursive: true, force: true }); });

/** 建立暫存資料夾（已 realpath，方便比對錯誤訊息不含絕對路徑）。 @returns 絕對路徑。 */
function temp(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'studio-upgrade-')));
  temps.push(directory);
  return directory;
}
/** 寫入檔案並建立上層資料夾。 @param input 根目錄、相對路徑與內容。 */
function put({ root, path, text }: { root: string; path: string; text: string | Buffer }) {
  const target = join(root, path);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, text);
}

test('compareVersions 逐段以數字比較', () => {
  assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
  assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
  assert.ok(compareVersions('0.9.9', '1.0.0') < 0);
});

test('canonicalJson 不受鍵順序影響，但陣列順序有意義；undefined 輸出為 undefined', () => {
  assert.equal(canonicalJson({ a: 1, b: { c: 2, d: 3 } }), canonicalJson({ b: { d: 3, c: 2 }, a: 1 }));
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
  assert.equal(canonicalJson(undefined), 'undefined');
});

/** 合併測試用的專案規範。 */
const projectConventions = {
  schemaVersion: 1, name: 'demo', version: '1.0.0', description: '舊', layers: { old: ['a/**'] }, naming: [], guidelines: ['專案準則'],
  ignore: ['dist/**'], exceptions: [{ rule: 'naming', path: 'x.ts', reason: '歷史', approvedBy: 'tony' }], variables: { project: 'mine', keep: 'yes' },
};

test('mergeConventions：規則欄位取來源，來源沒有的規則欄位不出現', () => {
  const source = {
    schemaVersion: 1, name: 'demo', version: '1.1.0', description: '新', layers: { fresh: ['b/**'] }, boundaries: [{ from: 'fresh', deny: ['old'], message: 'm' }],
    required: ['README.md'], naming: [{ pattern: '**/*.ts', style: 'kebab-case' }], headers: [], content: [], fixed: ['.editorconfig'], commands: [], adapters: {}, sync: { targets: [] },
  };
  const merged = mergeConventions({ project: { ...projectConventions, boundaries: [], required: ['OLD.md'], fixed: [], headers: [{ x: 1 }] }, source });
  for (const key of ['version', 'description', 'layers', 'boundaries', 'required', 'naming', 'headers', 'content', 'fixed', 'commands', 'adapters', 'sync']) {
    assert.deepEqual(merged.value[key], (source as Record<string, unknown>)[key], key);
  }
  const lean = mergeConventions({ project: { ...projectConventions, naming: [{ a: 1 }], boundaries: [{ x: 1 }] }, source: { schemaVersion: 1, name: 'demo', version: '1.1.0' } });
  assert.equal(Object.hasOwn(lean.value, 'naming'), false);
  assert.equal(Object.hasOwn(lean.value, 'boundaries'), false);
  assert.equal(Object.hasOwn(lean.value, 'layers'), false);
});

test('mergeConventions：exceptions、ignore 保留專案，來源不同時在 notes 說明', () => {
  const source = { schemaVersion: 1, name: 'demo', version: '1.1.0', exceptions: [], ignore: ['other/**'] };
  const merged = mergeConventions({ project: projectConventions, source });
  assert.deepEqual(merged.value.exceptions, projectConventions.exceptions);
  assert.deepEqual(merged.value.ignore, ['dist/**']);
  assert.equal(merged.notes.filter(note => note.includes('exceptions')).length, 1);
  assert.equal(merged.notes.filter(note => note.includes('ignore')).length, 1);
  const same = mergeConventions({ project: projectConventions, source: { ...source, exceptions: projectConventions.exceptions, ignore: ['dist/**'] } });
  assert.deepEqual(same.notes.filter(note => /exceptions|ignore/.test(note)), []);
  const absent = mergeConventions({ project: { schemaVersion: 1, name: 'demo', version: '1.0.0' }, source: { schemaVersion: 1, name: 'demo', version: '1.1.0', exceptions: [{ rule: 'naming', path: 'a', reason: 'r', approvedBy: 'x' }], ignore: ['a'] } });
  assert.equal(Object.hasOwn(absent.value, 'exceptions'), false);
  assert.equal(Object.hasOwn(absent.value, 'ignore'), false);
});

test('mergeConventions：variables 專案值優先、補上來源新增鍵並排序；兩邊都沒有時不出現', () => {
  const merged = mergeConventions({ project: projectConventions, source: { schemaVersion: 1, name: 'demo', version: '1.1.0', variables: { project: 'theirs', zeta: 'z', alpha: 'a' } } });
  assert.deepEqual(merged.value.variables, { project: 'mine', keep: 'yes', alpha: 'a', zeta: 'z' });
  assert.deepEqual(merged.addedVariables, ['alpha', 'zeta']);
  assert.ok(merged.notes.some(note => note.includes('alpha、zeta')));
  const none = mergeConventions({ project: { schemaVersion: 1, name: 'demo', version: '1.0.0' }, source: { schemaVersion: 1, name: 'demo', version: '1.1.0' } });
  assert.equal(Object.hasOwn(none.value, 'variables'), false);
  assert.deepEqual(none.addedVariables, []);
  const onlySource = mergeConventions({ project: { schemaVersion: 1, name: 'demo', version: '1.0.0' }, source: { schemaVersion: 1, name: 'demo', version: '1.1.0', variables: { a: '1' } } });
  assert.deepEqual(onlySource.value.variables, { a: '1' });
});

test('mergeConventions：guidelines 來源非空取來源，否則保留專案', () => {
  const base = { schemaVersion: 1, name: 'demo', version: '1.1.0' };
  const fromSource = mergeConventions({ project: projectConventions, source: { ...base, guidelines: ['新準則'] } });
  assert.deepEqual(fromSource.value.guidelines, ['新準則']);
  assert.equal(fromSource.guidelines, 'source');
  for (const source of [{ ...base, guidelines: [] }, base]) {
    const kept = mergeConventions({ project: projectConventions, source });
    assert.deepEqual(kept.value.guidelines, ['專案準則']);
    assert.equal(kept.guidelines, 'project');
  }
  const neither = mergeConventions({ project: { schemaVersion: 1, name: 'demo', version: '1.0.0' }, source: base });
  assert.equal(Object.hasOwn(neither.value, 'guidelines'), false);
  assert.equal(neither.guidelines, 'project');
});

test('mergeConventions：鍵順序依來源，缺少的保留欄位依序附加，文字為 2 空白縮排加結尾換行', () => {
  const merged = mergeConventions({
    project: { ...projectConventions, guidelines: ['g'] },
    source: { version: '1.1.0', schemaVersion: 1, name: 'demo', layers: {} },
  });
  assert.deepEqual(Object.keys(merged.value), ['version', 'schemaVersion', 'name', 'layers', 'guidelines', 'ignore', 'exceptions', 'variables']);
  assert.ok(merged.text.endsWith('}\n'));
  assert.equal(merged.text, `${JSON.stringify(merged.value, null, 2)}\n`);
  assert.match(merged.text, /\n {2}"version": "1\.1\.0",/);
});

test('mergeConventions：changed 只列內容不同的欄位，順序依 replacedFields 後接 guidelines', () => {
  const project = { schemaVersion: 1, name: 'demo', version: '1.0.0', description: 'd', layers: { a: ['x'] }, naming: [], guidelines: ['舊'] };
  const source = { schemaVersion: 1, name: 'demo', version: '1.1.0', description: 'd', layers: { a: ['x'] }, naming: [{ pattern: 'p', style: 'kebab-case' }], guidelines: ['新'] };
  const merged = mergeConventions({ project, source });
  assert.deepEqual(merged.changed, ['version', 'naming', 'guidelines']);
  assert.deepEqual(replacedFields.filter(key => merged.changed.includes(key)), ['version', 'naming']);
  // 鍵順序不同但語意相同的欄位不算改變
  const reordered = mergeConventions({ project: { ...project, layers: { b: ['y'], a: ['x'] } }, source: { ...source, layers: { a: ['x'], b: ['y'] } } });
  assert.equal(reordered.changed.includes('layers'), false);
  // 來源移除欄位也算改變
  assert.deepEqual(mergeConventions({ project: { ...project, boundaries: [{ x: 1 }] }, source }).changed.includes('boundaries'), true);
});

test('mergeConventions：來源的未知欄位不被吞掉（之後由 parseConventions 拒絕）', () => {
  const merged = mergeConventions({ project: projectConventions, source: { schemaVersion: 1, name: 'demo', version: '1.1.0', foo: { bar: 1 } } });
  assert.deepEqual(merged.value.foo, { bar: 1 });
});

test('diffRecipes 分類新增、修改、刪除並依路徑排序，未變的不列出', () => {
  const project = new Map([['.studio/recipes/z.json', 'z'], ['.studio/recipes/keep.json', 'k'], ['.studio/recipes/b.json', 'old'], ['.studio/recipes/a.json', 'gone']]);
  const source = new Map([['.studio/recipes/new2.json', '2'], ['.studio/recipes/new1.json', '1'], ['.studio/recipes/keep.json', 'k'], ['.studio/recipes/b.json', 'new'], ['.studio/recipes/z.json', 'z2']]);
  assert.deepEqual(diffRecipes({ project, source }), {
    create: [{ path: '.studio/recipes/new1.json', text: '1' }, { path: '.studio/recipes/new2.json', text: '2' }],
    edits: [{ path: '.studio/recipes/b.json', before: 'old', after: 'new' }, { path: '.studio/recipes/z.json', before: 'z', after: 'z2' }],
    remove: [{ path: '.studio/recipes/a.json', before: 'gone' }],
  });
});

test('upgradeLock：沿用舊固定檔雜湊、新固定檔以目前內容鎖定、讀不到列入 missing、移除不再固定的路徑', () => {
  const conventionsText = '{"name":"demo"}\n';
  const previous = {
    schemaVersion: 1 as const, tool: '1.0.0', lockedAt: '2026-01-01T00:00:00.000Z', conventions: 'old',
    fixed: { 'keep.txt': hashText('原始'), 'dropped.txt': hashText('x') }, recipes: {},
  };
  const reads: string[] = [];
  const result = upgradeLock({
    conventionsText, recipeTexts: { '.studio/recipes/a.json': 'a' }, fixed: ['keep.txt', 'new.txt', 'gone.txt', 'also-new.txt'], previous,
    readFixed: path => { reads.push(path); return path === 'gone.txt' ? null : `目前 ${path}`; }, tool: '1.1.0', now: new Date('2026-11-23T00:00:00.000Z'),
  });
  assert.equal(result.lock.fixed['keep.txt'], hashText('原始'));
  assert.equal(result.lock.fixed['new.txt'], hashText('目前 new.txt'));
  assert.equal(Object.hasOwn(result.lock.fixed, 'gone.txt'), false);
  assert.equal(Object.hasOwn(result.lock.fixed, 'dropped.txt'), false);
  assert.deepEqual(Object.keys(result.lock.fixed), ['also-new.txt', 'keep.txt', 'new.txt']);
  assert.deepEqual(result.newlyLocked, ['also-new.txt', 'new.txt']);
  assert.deepEqual(result.missing, ['gone.txt']);
  assert.equal(reads.includes('keep.txt'), false);
  assert.equal(result.lock.conventions, hashText(conventionsText));
  assert.deepEqual(result.lock.recipes, { '.studio/recipes/a.json': hashText('a') });
  assert.equal(result.lock.tool, '1.1.0');
  assert.equal(result.lock.lockedAt, '2026-11-23T00:00:00.000Z');
});

test('sameLock 只忽略 lockedAt', () => {
  const lock = { schemaVersion: 1 as const, tool: '1.0.0', lockedAt: 'a', conventions: 'c', fixed: { a: '1', b: '2' }, recipes: {} };
  assert.equal(sameLock(lock, { ...lock, lockedAt: 'b', fixed: { b: '2', a: '1' } }), true);
  assert.equal(sameLock(lock, { ...lock, tool: '1.0.1' }), false);
  assert.equal(sameLock(lock, { ...lock, fixed: { a: '1' } }), false);
});

/** 打包後的 studio.mjs 文字與其版本。 */
let bundle = { text: '', version: '' };
before(async () => {
  const directory = temp();
  const { outfile, version } = await buildStudio({ outfile: join(directory, 'studio.mjs') });
  bundle = { text: readFileSync(outfile, 'utf8'), version };
});

test('binaryVersion 讀得出打包產物的版本，原始碼與任意文字回傳 null', () => {
  assert.equal(binaryVersion(bundle.text), bundle.version);
  assert.equal(binaryVersion(readFileSync(join(process.cwd(), 'packages/studio-kit/src/bin.ts'), 'utf8')), null);
  assert.equal(binaryVersion('hello'), null);
  assert.equal(binaryVersion(''), null);
});

test('isUpgradePath 只接受 .studio/ 底下的專案相對 POSIX 路徑', () => {
  for (const path of ['.studio/studio.mjs', '.studio/conventions.json', '.studio/lock.json', '.studio/recipes/a/b.json']) {
    assert.equal(isUpgradePath(path), true, path);
  }
});

test('isUpgradePath 拒絕絕對路徑、跳出專案、空或 . 段落、反斜線與控制字元', () => {
  const rejected: Record<string, string> = {
    絕對路徑: '/etc/passwd', 磁碟機: 'C:/x/y', 上層: '../x', 中間上層: '.studio/../x', 空段落: '.studio//x', 點段落: '.studio/./x', 反斜線: '.studio\\x',
    換行: '.studio/a\nb', 空字元: '.studio/a\u0000', 空字串: '', 結尾斜線: '.studio/recipes/', 僅資料夾: '.studio', 超長: `.studio/${'a'.repeat(300)}`,
  };
  for (const [name, path] of Object.entries(rejected)) assert.equal(isUpgradePath(path), false, name);
});

test('isUpgradePath 拒絕 .studio 以外與 .git，大小寫不影響 .git 判斷且 .studio 必須完全相同', () => {
  const rejected: Record<string, string> = {
    業務檔案: 'apps/x.ts', 根目錄檔案: 'AGENTS.md', 大寫上層: '.STUDIO/x', 混合大小寫: '.Studio/lock.json', git: '.git/hooks/pre-commit', 大寫git: '.GIT/config',
    內層git: '.studio/recipes/.git/x', gitignore: '.studio/recipes/.gitignore', gitattributes: '.studio/recipes/a/.GitAttributes', gitkeep: '.studio/recipes/.gitkeep', 內層大寫git: '.studio/recipes/.GiT/x', 結尾點: '.studio/recipes/a.', 非法字元: '.studio/recipes/a b.json', 中文: '.studio/recipes/範本.json',
  };
  for (const [name, path] of Object.entries(rejected)) assert.equal(isUpgradePath(path), false, name);
});

test('upgradePathErrors 逐一回報不合法路徑，並攔截只差大小寫的重複', () => {
  assert.deepEqual(upgradePathErrors({ paths: ['.studio/lock.json', '.studio/recipes/a.json'] }), []);
  const errors = upgradePathErrors({ paths: ['.studio/lock.json', '../x', '.studio/recipes/A.json', '.studio/recipes/a.json'] });
  assert.deepEqual(errors.map(error => error.path), ['../x', '.studio/recipes/a.json']);
  assert.match(errors[1].message, /大小寫/);
});

/** 建立標準的來源資料夾。 @returns 來源根目錄。 */
function makeSource(): string {
  const root = temp();
  put({ root, path: '.studio/conventions.json', text: '{"schemaVersion":1,"name":"demo","version":"1.1.0"}\n' });
  put({ root, path: '.studio/recipes/a/recipe.json', text: 'A' });
  put({ root, path: '.studio/recipes/b.txt', text: 'B' });
  return root;
}
/** 確認錯誤訊息沒有洩漏暫存資料夾的絕對路徑。 @param input 錯誤清單與根目錄。 */
function assertNoAbsolute({ errors, root }: { errors: unknown; root: string }) {
  const text = JSON.stringify(errors);
  assert.equal(text.includes(root), false, text);
  assert.equal(text.includes('/private'), false, text);
}

test('readRecipeTree 巢狀讀取並依路徑排序，資料夾不存在回傳空', () => {
  const root = makeSource();
  put({ root, path: '.studio/recipes/a-b/z.json', text: 'Z' });
  const result = readRecipeTree({ base: root, label: '專案' });
  assert.deepEqual(result.errors, []);
  assert.deepEqual([...result.files.keys()], ['.studio/recipes/a-b/z.json', '.studio/recipes/a/recipe.json', '.studio/recipes/b.txt']);
  assert.equal(result.files.get('.studio/recipes/b.txt'), 'B');
  const empty = readRecipeTree({ base: temp(), label: '專案' });
  assert.equal(empty.files.size, 0);
  assert.deepEqual(empty.errors, []);
});

test('readRecipeTree 拒絕符號連結的檔案、資料夾與 recipes 本身', () => {
  const outside = temp();
  put({ root: outside, path: 'secret.txt', text: '機密' });
  const file = makeSource();
  symlinkSync(join(outside, 'secret.txt'), join(file, '.studio/recipes/link.txt'));
  const fileResult = readRecipeTree({ base: file, label: '來源' });
  assert.deepEqual(fileResult.errors.map(error => error.path), ['.studio/recipes/link.txt']);
  assert.match(fileResult.errors[0].message, /符號連結/);
  assert.equal([...fileResult.files.values()].includes('機密'), false);
  assertNoAbsolute({ errors: fileResult.errors, root: file });

  const directory = makeSource();
  symlinkSync(outside, join(directory, '.studio/recipes/dir'));
  const directoryResult = readRecipeTree({ base: directory, label: '來源' });
  assert.deepEqual(directoryResult.errors.map(error => error.path), ['.studio/recipes/dir']);
  assert.equal([...directoryResult.files.keys()].some(path => path.includes('secret')), false);

  const top = temp();
  mkdirSync(join(top, '.studio'));
  symlinkSync(outside, join(top, '.studio/recipes'));
  const topResult = readRecipeTree({ base: top, label: '專案' });
  assert.deepEqual(topResult.errors.map(error => error.path), ['.studio/recipes']);
  assert.equal(topResult.files.size, 0);
  assertNoAbsolute({ errors: topResult.errors, root: top });
});

test('readRecipeTree 拒絕空白、中文、.git 與只差大小寫的檔名，訊息不含絕對路徑', () => {
  const root = makeSource();
  put({ root, path: '.studio/recipes/has space.txt', text: 'x' });
  put({ root, path: '.studio/recipes/範本.txt', text: 'x' });
  put({ root, path: '.studio/recipes/.GIT/config', text: 'x' });
  const result = readRecipeTree({ base: root, label: '來源' });
  assert.equal(result.errors.length, 3);
  assert.deepEqual(result.errors.map(error => error.path).sort(), ['.studio/recipes/(名稱不合法)', '.studio/recipes/(名稱不合法)', '.studio/recipes/.GIT']);
  assertNoAbsolute({ errors: result.errors, root });
  assert.equal([...result.files.keys()].some(path => /space|範本|GIT/.test(path)), false);

  const collide = temp();
  put({ root: collide, path: '.studio/recipes/Same.txt', text: '1' });
  put({ root: collide, path: '.studio/recipes/same.txt', text: '2' });
  const collision = readRecipeTree({ base: collide, label: '來源' });
  // 不分大小寫的檔案系統上兩者是同一個檔案（只剩一個），此時沒有衝突可言
  if (collision.files.size === 2) assert.match(collision.errors.map(error => error.message).join(), /大小寫/);
});

test('readRecipeTree 拒絕過大、含 NUL、過深與過多的檔案', () => {
  const big = makeSource();
  put({ root: big, path: '.studio/recipes/big.bin.txt', text: 'a'.repeat(1024 * 1024 + 1) });
  const bigResult = readRecipeTree({ base: big, label: '來源' });
  assert.deepEqual(bigResult.errors.map(error => error.path), ['.studio/recipes/big.bin.txt']);
  assert.match(bigResult.errors[0].message, /1 MiB/);

  const nul = makeSource();
  put({ root: nul, path: '.studio/recipes/nul.txt', text: Buffer.from([97, 0, 98]) });
  const nulResult = readRecipeTree({ base: nul, label: '專案' });
  assert.deepEqual(nulResult.errors.map(error => error.path), ['.studio/recipes/nul.txt']);
  assert.match(nulResult.errors[0].message, /二進位/);

  const deep = temp();
  const nested = Array.from({ length: 8 }, (_, index) => `d${index}`).join('/');
  put({ root: deep, path: `.studio/recipes/${nested}/x.txt`, text: 'x' });
  const deepResult = readRecipeTree({ base: deep, label: '來源' });
  assert.equal(deepResult.errors.length, 1);
  assert.match(deepResult.errors[0].message, /8 層/);
  assertNoAbsolute({ errors: deepResult.errors, root: deep });

  const many = temp();
  for (let index = 0; index <= maxRecipeFiles; index += 1) put({ root: many, path: `.studio/recipes/f${index}.txt`, text: 'x' });
  const manyResult = readRecipeTree({ base: many, label: '來源' });
  assert.deepEqual(manyResult.errors.map(error => error.path), ['.studio/recipes']);
  assert.match(manyResult.errors[0].message, new RegExp(`${maxRecipeFiles} 個`));

  const long = temp();
  put({ root: long, path: `.studio/recipes/${'a'.repeat(250)}.txt`, text: 'x' });
  assert.equal(readRecipeTree({ base: long, label: '來源' }).errors.length, 1);
});

test('readUpgradeSource 讀取來源規範與範本', () => {
  const root = makeSource();
  const result = readUpgradeSource({ from: root });
  assert.deepEqual(result.errors, []);
  assert.equal(result.value?.conventionsText, '{"schemaVersion":1,"name":"demo","version":"1.1.0"}\n');
  assert.deepEqual([...(result.value?.recipes.keys() ?? [])], ['.studio/recipes/a/recipe.json', '.studio/recipes/b.txt']);
  assert.deepEqual(result.value?.ignored, []);
});

test('readUpgradeSource：找不到來源、沒有 .studio、.studio 或 conventions.json 是符號連結', () => {
  const missing = readUpgradeSource({ from: join(temp(), 'nope') });
  assert.equal(missing.value, null);
  assert.deepEqual(missing.errors, [{ path: '(來源)', message: '找不到來源資料夾' }]);
  const file = temp();
  put({ root: file, path: 'f.txt', text: 'x' });
  assert.deepEqual(readUpgradeSource({ from: join(file, 'f.txt') }).errors, [{ path: '(來源)', message: '找不到來源資料夾' }]);

  const none = temp();
  const noStudio = readUpgradeSource({ from: none });
  assert.equal(noStudio.value, null);
  assert.deepEqual(noStudio.errors, [{ path: '(來源)', message: '來源資料夾沒有 .studio/conventions.json' }]);

  const real = makeSource();
  const linked = temp();
  symlinkSync(join(real, '.studio'), join(linked, '.studio'));
  const linkedStudio = readUpgradeSource({ from: linked });
  assert.equal(linkedStudio.value, null);
  assert.deepEqual(linkedStudio.errors.map(error => error.path), ['.studio']);

  const noConventions = temp();
  mkdirSync(join(noConventions, '.studio'));
  assert.deepEqual(readUpgradeSource({ from: noConventions }).errors, [{ path: '(來源)', message: '來源資料夾沒有 .studio/conventions.json' }]);

  const linkedConventions = temp();
  put({ root: linkedConventions, path: 'outside.json', text: '{}' });
  mkdirSync(join(linkedConventions, '.studio'));
  symlinkSync(join(linkedConventions, 'outside.json'), join(linkedConventions, '.studio/conventions.json'));
  const linkResult = readUpgradeSource({ from: linkedConventions });
  assert.equal(linkResult.value, null);
  assert.deepEqual(linkResult.errors.map(error => error.path), ['.studio/conventions.json']);
  assertNoAbsolute({ errors: linkResult.errors, root: linkedConventions });
});

test('readUpgradeSource：.studio 內未使用的項目列入 ignored 並附原因，.studio 以外完全不讀', () => {
  const root = makeSource();
  put({ root, path: '.studio/lock.json', text: '{}' });
  put({ root, path: '.studio/studio.mjs', text: '//' });
  put({ root, path: '.studio/hooks/pre-commit', text: '#!/bin/sh' });
  put({ root, path: '.studio/README.md', text: 'x' });
  put({ root, path: '.studio/has space.txt', text: 'x' });
  put({ root, path: 'apps/x.ts', text: 'export {};' });
  const result = readUpgradeSource({ from: root });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.value?.ignored, [
    { path: '.studio/(名稱不合法)', reason: '不屬於升級範圍' },
    { path: '.studio/README.md', reason: '不屬於升級範圍' },
    { path: '.studio/hooks', reason: '由升級後的 sync 重新產生' },
    { path: '.studio/lock.json', reason: '升級後依新規範重新產生' },
    { path: '.studio/studio.mjs', reason: '改用執行中的 studio.mjs' },
  ]);
  assert.equal(JSON.stringify(result).includes('apps/x.ts'), false);
  assert.equal(JSON.stringify(result).includes('export {}'), false);
});

test('readUpgradeSource：from 本身是符號連結時可讀取，其下的錯誤仍會回報', () => {
  const real = makeSource();
  const holder = temp();
  const link = join(holder, 'source-link');
  symlinkSync(real, link);
  const result = readUpgradeSource({ from: link });
  assert.deepEqual(result.errors, []);
  assert.equal(result.value?.recipes.size, 2);

  const bad = makeSource();
  put({ root: bad, path: '.studio/recipes/bad name.txt', text: 'x' });
  const badResult = readUpgradeSource({ from: bad });
  assert.equal(badResult.value, null);
  assert.equal(badResult.errors.length, 1);
  assertNoAbsolute({ errors: badResult.errors, root: bad });
});

test('isUpgradeSegment 拒絕任何以 .git 開頭的名稱（不分大小寫）', () => {
  for (const name of ['.git', '.GIT', '.gitignore', '.gitattributes', '.gitmodules', '.GitKeep']) assert.equal(isUpgradeSegment(name), false, name);
  for (const name of ['git.txt', 'a.git', 'recipe.json', '.studio']) assert.equal(isUpgradeSegment(name), true, name);
});

test('caseDuplicates 回報不分大小寫下與先前重複的項目', () => {
  assert.deepEqual(caseDuplicates({ paths: ['a', 'B', 'A', 'b', 'c'] }), ['A', 'b']);
  assert.deepEqual(caseDuplicates({ paths: ['a', 'b'] }), []);
});

test('readRecipeTree 拒絕 .gitignore、.gitattributes、.gitmodules 等 .git 開頭的檔名，避免 check 與 lock 不一致', () => {
  const root = makeSource();
  put({ root, path: '.studio/recipes/.gitignore', text: '*\n' });
  put({ root, path: '.studio/recipes/a/.GitAttributes', text: 'x' });
  put({ root, path: '.studio/recipes/.gitmodules', text: 'x' });
  const result = readRecipeTree({ base: root, label: '來源' });
  assert.deepEqual(result.errors.map(error => error.path).sort(), ['.studio/recipes/.gitignore', '.studio/recipes/.gitmodules', '.studio/recipes/a/.GitAttributes']);
  assert.ok(result.errors.every(error => error.message.includes('.git')));
  assert.equal([...result.files.keys()].some(path => /\.git/i.test(path)), false);
  assertNoAbsolute({ errors: result.errors, root });
});

/** 記錄範本資料夾內 readFileSync 的呼叫，其餘照常讀取。 @returns 被讀取的路徑清單。 */
function spyReads(context: { mock: { method: (object: object, name: 'readFileSync', implementation: (...args: Parameters<typeof fs.readFileSync>) => unknown) => unknown } }): string[] {
  const original = fs.readFileSync;
  const reads: string[] = [];
  context.mock.method(fs, 'readFileSync', (...args: Parameters<typeof original>) => {
    if (String(args[0]).includes('/.studio/recipes/')) reads.push(String(args[0]));
    return original(...args);
  });
  return reads;
}

test('readRecipeTree 超過檔案數上限時立即停止讀取，只回報一個錯誤', context => {
  const root = temp();
  for (let index = 0; index < maxRecipeFiles + 90; index += 1) put({ root, path: `.studio/recipes/f${String(index).padStart(4, '0')}.txt`, text: 'x' });
  const reads = spyReads(context);
  const result = readRecipeTree({ base: root, label: '專案' });
  assert.ok(reads.length <= maxRecipeFiles, `讀了 ${reads.length} 個檔案`);
  assert.deepEqual(result.errors.map(error => error.path), ['.studio/recipes']);
  assert.match(result.errors[0].message, new RegExp(`${maxRecipeFiles} 個`));
});

test('readRecipeTree 超過總大小上限時在讀取前停止，不把整棵樹讀進記憶體', context => {
  const root = temp();
  const chunk = 'a'.repeat(900 * 1024);
  for (let index = 0; index < 8; index += 1) put({ root, path: `.studio/recipes/big${index}.txt`, text: chunk });
  const reads = spyReads(context);
  const result = readRecipeTree({ base: root, label: '來源' });
  assert.ok(reads.length * chunk.length <= maxRecipeBytes, `讀了 ${reads.length} 個大檔`);
  assert.deepEqual(result.errors.map(error => error.path), ['.studio/recipes']);
  assert.match(result.errors[0].message, /4 MiB/);
});

test('readRecipeTree 的錯誤清單有上限，超出的以一行摘要代替', () => {
  const root = temp();
  for (let index = 0; index < maxTreeErrors * 3; index += 1) put({ root, path: `.studio/recipes/bad name ${index}.txt`, text: 'x' });
  const result = readRecipeTree({ base: root, label: '來源' });
  assert.ok(result.errors.length <= maxTreeErrors + 1, `錯誤 ${result.errors.length} 筆`);
  assert.match(result.errors[result.errors.length - 1].message, /其他問題未列出/);
  assertNoAbsolute({ errors: result.errors, root });
});

test('mergeConventions：來源的 __proto__ 鍵不污染原型，也不影響 changed；unsafeKeyErrors 回報可讀錯誤', () => {
  const source = JSON.parse('{"schemaVersion":1,"name":"demo","version":"1.1.0","__proto__":{"layers":{"x":["y"]}}}') as Record<string, unknown>;
  const project = { schemaVersion: 1, name: 'demo', version: '1.0.0' };
  const merged = mergeConventions({ project, source });
  assert.equal(Object.getPrototypeOf(merged.value), Object.prototype);
  assert.equal(Object.hasOwn(merged.value, 'layers'), false);
  assert.equal(merged.changed.includes('layers'), false);
  assert.ok(Object.hasOwn(merged.value, '__proto__'), '鍵必須保留，讓之後的格式驗證拒絕');
  assert.equal(({} as Record<string, unknown>).layers, undefined);
  const errors = unsafeKeyErrors({ value: source, label: '來源' });
  assert.deepEqual(errors.map(error => error.path), ['來源 conventions.json:__proto__']);
  assert.match(errors[0].message, /__proto__/);
  assert.deepEqual(unsafeKeyErrors({ value: JSON.parse('{"a":{"b":[{"__proto__":1}]}}'), label: '專案' }).map(error => error.path), ['專案 conventions.json:a.b[0].__proto__']);
  assert.deepEqual(unsafeKeyErrors({ value: project, label: '專案' }), []);
});

test('upgradeLock：固定檔路徑為 __proto__ 時不污染原型', () => {
  const previous = { schemaVersion: 1 as const, tool: '1.0.0', lockedAt: 'a', conventions: 'c', fixed: {}, recipes: {} };
  const result = upgradeLock({ conventionsText: '{}', recipeTexts: {}, fixed: ['__proto__'], previous, readFixed: () => '內容', tool: '1.1.0', now: new Date(0) });
  assert.equal(Object.getPrototypeOf(result.lock.fixed), Object.prototype);
  assert.deepEqual(result.newlyLocked, ['__proto__']);
  assert.ok(Object.hasOwn(result.lock.fixed, '__proto__'));
});

test('readRecipeTree：不是有效 UTF-8 的檔案被拒絕（不悄悄換成 U+FFFD）；有 BOM 的合法文字保留 BOM', () => {
  const bad = makeSource();
  put({ root: bad, path: '.studio/recipes/latin1.txt', text: Buffer.from([0xff, 0xfe, 0x41]) });
  const result = readRecipeTree({ base: bad, label: '來源' });
  assert.deepEqual(result.errors.map(error => error.path), ['.studio/recipes/latin1.txt']);
  assert.match(result.errors[0].message, /不是有效的 UTF-8 文字/);
  assert.equal(result.files.has('.studio/recipes/latin1.txt'), false);

  const bom = makeSource();
  put({ root: bom, path: '.studio/recipes/bom.txt', text: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('內容')]) });
  const ok = readRecipeTree({ base: bom, label: '來源' });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.files.get('.studio/recipes/bom.txt'), '﻿內容');
});

/** @file 驗證命名、檔頭與禁止寫法規則：多條規則同時套用、資料夾命名、檔名主體取法、BOM 與每檔筆數上限。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNaming, directoriesOf, nameStem } from '../packages/studio-kit/src/naming';
import { checkContent, checkHeaders } from '../packages/studio-kit/src/text-rules';
import type { NamingRule } from '../packages/studio-kit/src/validation';

/** 補齊命名規則預設值，測試只寫關心的欄位。 @param rule 部分規則。 @returns 完整規則。 */
const naming = (rule: Partial<NamingRule> & { include: string }): NamingRule => ({ target: 'file', stem: 'first-dot', ...rule });
/** 以記憶體檔案提供文字。 @param files 路徑與內容。 @returns TextOf 函式。 */
const textOf = (files: Record<string, string>) => (path: string) => files[path];

test('檔名主體預設取第一個點之前，full 取去掉最後副檔名，點開頭的檔案不檢查', () => {
  assert.equal(nameStem({ name: 'status.controller.ts', stem: 'first-dot' }), 'status');
  assert.equal(nameStem({ name: 'v1.2-notes.md', stem: 'full' }), 'v1.2-notes');
  assert.equal(nameStem({ name: '.editorconfig', stem: 'first-dot' }), null);
});

test('一個檔案符合多條命名規則時每條都要符合，自訂訊息優先', () => {
  const findings = checkNaming({
    rules: [
      naming({ include: 'src/**/*.ts', style: 'kebab-case' }),
      naming({ include: 'src/**/*.controller.ts', pattern: '^[a-z-]+$', message: 'Controller 檔名須為小寫' }),
    ],
    files: ['src/order-list.ts', 'src/OrderList.ts', 'src/Bad.controller.ts', 'src/.hidden.ts'],
  });
  assert.deepEqual(findings.map(finding => `${finding.path}|${finding.message}`), [
    'src/OrderList.ts|檔名「OrderList」須使用 kebab-case',
    'src/Bad.controller.ts|檔名「Bad」須使用 kebab-case',
    'src/Bad.controller.ts|Controller 檔名須為小寫',
  ]);
});

test('stem 設為 full 時以完整主體比對', () => {
  const findings = checkNaming({ rules: [naming({ include: 'docs/*.md', style: 'kebab-case', stem: 'full' })], files: ['docs/v1.2-notes.md', 'docs/guide.md'] });
  assert.deepEqual(findings.map(finding => finding.path), ['docs/v1.2-notes.md']);
});

test('資料夾命名以檔案的上層資料夾比對', () => {
  assert.deepEqual(directoriesOf(['src/orders/a.ts', 'src/UserProfile/b.ts', 'README.md']), ['src', 'src/UserProfile', 'src/orders']);
  const findings = checkNaming({
    rules: [naming({ include: 'src/**', target: 'directory', style: 'kebab-case' })],
    files: ['src/orders/a.ts', 'src/UserProfile/b.ts'],
  });
  assert.deepEqual(findings.map(finding => [finding.path, finding.message]), [['src/UserProfile', '資料夾名稱「UserProfile」須使用 kebab-case']]);
});

test('檔頭去掉 BOM 後比對開頭', () => {
  const files = { 'a.ts': '﻿/** @file 甲。 */\n', 'b.ts': 'const value = 1;\n', 'c.md': '# 不檢查\n' };
  const findings = checkHeaders({ rules: [{ include: '*.ts', pattern: '^/\\*\\* @file ', message: '第一行須有 @file 文件註解' }], files: Object.keys(files), text: textOf(files) });
  assert.deepEqual(findings, [{ rule: 'headers', path: 'b.ts', line: 1, message: '第一行須有 @file 文件註解' }]);
});

test('禁止寫法逐行比對，支援 i 旗標，同檔同規則最多 20 筆', () => {
  const files = { 'a.ts': Array.from({ length: 25 }, () => 'CONSOLE.LOG(1);').join('\n'), 'b.ts': 'logger.info(1);\r\nconsole.log(2);\r\n' };
  const findings = checkContent({ rules: [{ include: '*.ts', forbid: 'console\\.log', flags: 'i', message: '請改用 logger' }], files: Object.keys(files), text: textOf(files) });
  assert.equal(findings.filter(finding => finding.path === 'a.ts').length, 20);
  assert.deepEqual(findings.find(finding => finding.path === 'b.ts'), { rule: 'content', path: 'b.ts', line: 2, message: '請改用 logger' });
});

test('讀不到的檔案不產生檔頭或內容問題', () => {
  const rules = [{ include: '*.ts', pattern: '^x', message: '檔頭' }];
  assert.deepEqual(checkHeaders({ rules, files: ['a.ts'], text: () => undefined }), []);
});

/** @file 驗證標記插入：縮排、多行、冪等、標記前綴不誤中、找不到或重複標記、沿用 CRLF。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planInsert } from '../packages/studio-kit/src/insert';

/** 含兩個標記的 NestJS 根模組。 */
const appModule = [
  "import { StatusModule } from './modules/status/status.module';",
  '// studio:module-imports',
  '',
  '@Module({',
  '  imports: [',
  '    StatusModule,',
  '    // studio:module-list',
  '  ],',
  '})',
  'export class AppModule {}',
  '',
].join('\n');

test('插入在標記上方並套用標記的縮排，多次插入依序累積', () => {
  const first = planInsert({ text: appModule, marker: 'studio:module-list', insert: 'OrdersModule,' });
  assert.equal(first.status, 'inserted');
  const second = planInsert({ text: first.status === 'inserted' ? first.text : '', marker: 'studio:module-list', insert: 'UsersModule,' });
  assert.ok(second.status === 'inserted');
  assert.ok(second.text.includes('    StatusModule,\n    OrdersModule,\n    UsersModule,\n    // studio:module-list\n'));
  assert.ok(second.text.endsWith('export class AppModule {}\n'));
});

test('多行內容逐行套用縮排，空行不加縮排', () => {
  const result = planInsert({ text: '  // studio:x\n', marker: 'studio:x', insert: 'a();\n\nb();' });
  assert.deepEqual(result, { status: 'inserted', text: '  a();\n\n  b();\n  // studio:x\n' });
});

test('內容已存在時略過（比對時忽略前後空白），重複執行不會插兩次', () => {
  const once = planInsert({ text: appModule, marker: 'studio:module-list', insert: 'OrdersModule,' });
  const text = once.status === 'inserted' ? once.text : '';
  assert.deepEqual(planInsert({ text, marker: 'studio:module-list', insert: 'OrdersModule,' }), { status: 'exists' });
  assert.deepEqual(planInsert({ text: 'StatusModule,\n// studio:x\n', marker: 'studio:x', insert: '  StatusModule,' }), { status: 'exists' });
});

test('studio:module 不會誤中 studio:module-list；找不到或重複標記交給手動處理', () => {
  assert.deepEqual(planInsert({ text: appModule, marker: 'studio:module', insert: 'x' }), { status: 'manual', reason: '找不到標記 studio:module' });
  assert.deepEqual(planInsert({ text: '// studio:x\n// studio:x\n', marker: 'studio:x', insert: 'y' }), { status: 'manual', reason: '標記 studio:x 出現 2 次' });
  assert.equal(planInsert({ text: '<!-- studio:x -->\n', marker: 'studio:x', insert: '<li/>' }).status, 'inserted');
});

test('CRLF 檔案沿用 CRLF', () => {
  assert.deepEqual(planInsert({ text: 'a\r\n  // studio:x\r\n', marker: 'studio:x', insert: 'b();' }), { status: 'inserted', text: 'a\r\n  b();\r\n  // studio:x\r\n' });
});

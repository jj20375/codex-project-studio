/** @file 驗證統一標準的自動檢查：區塊註解提早閉合（TS 與 Vue script）、資料庫結構（SQL 與 EF Core migration 的 COMMENT、snake_case、時間欄位與軟刪除）、單檔行數警告，以及引擎把警告排除在未通過之外。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBlockComments, strayCommentEnds } from '../packages/studio-kit/src/block-comments';
import { checkDdl } from '../packages/studio-kit/src/ddl';
import { checkProject } from '../packages/studio-kit/src/engine';
import { checkFileLength, countLines } from '../packages/studio-kit/src/file-length';
import { buildReport, exitCodeOf, formatText } from '../packages/studio-kit/src/report';

/** 以記憶體檔案提供文字。 @param files 路徑與內容。 @returns TextOf 函式。 */
const textOf = (files: Record<string, string>) => (path: string) => files[path];
/** 星號斜線；測試資料以拼接產生，避免本檔自己的註解被提早閉合。 */
const end = '*' + '/';

test('區塊註解：glob 的 **/ 讓單行與多行 JSDoc 提早閉合，都在多出來的結尾那行回報', () => {
  const singleLine = `/** 對應 src/**${end}*.vue 的檔案 ${end}\nexport const a = 1;\n`;
  assert.deepEqual(strayCommentEnds(singleLine), [{ line: 1, closedAt: 1 }]);
  const multiLine = `/**\n * 掃描 apps/*${end}src 底下\n ${end}\nexport const b = 2;\n`;
  assert.deepEqual(strayCommentEnds(multiLine), [{ line: 3, closedAt: 2 }]);
});

test('區塊註解：字串、樣板字串、單行註解與正規式裡的星號斜線不誤判', () => {
  const source = [
    `const glob = 'src/**${end}*.ts';`,
    `const path = "a${end}b";`,
    'const nested = `x ${`y' + end + '`} z' + end + '`;',
    `// 單行註解裡的 src/**${end}*.ts 沒有問題`,
    `const pattern = /a*${end}g;`,
    `const parts = text.split(/\\s*${end});`,
    'function f() { return /[*/]+/.test(x); }',
    `const half = total / 2; const ratio = a${end}b;`,
  ].join('\n');
  // 最後一行的 a */ b 是程式碼裡真的多出來的結尾，必須被抓到
  assert.deepEqual(strayCommentEnds(source).map(item => item.line), [8]);
  assert.deepEqual(strayCommentEnds(`/* 正常的註解 ${end}\nconst ok = 1;\n/**\n * 多行也正常\n ${end}\n`), []);
});

test('區塊註解：Vue 只檢查 script 區塊並換算回原檔行號，include 以外與非程式檔不檢查', () => {
  const vue = [
    '<!-- @file 範例 -->',
    '<script setup lang="ts">',
    `/** 篩選 pages/**${end}*.astro 的路由 ${end}`,
    'const routes = 1;',
    '</script>',
    '<template><p>*/ 樣板文字不檢查</p></template>',
  ].join('\n');
  const findings = checkBlockComments({
    adapter: { include: ['web/**'] },
    files: ['web/Page.vue', 'web/notes.md', 'other/Skip.vue'],
    text: textOf({ 'web/Page.vue': vue, 'web/notes.md': `/** a${end}b ${end}`, 'other/Skip.vue': vue }),
  });
  assert.deepEqual(findings.map(finding => `${finding.path}:${finding.line}`), ['web/Page.vue:3']);
  assert.match(findings[0].message, /區塊註解提早結束：第 3 行的多行註解內含/);
});

test('資料庫結構（SQL）：缺 COMMENT、非 snake_case、缺時間欄位、時間型別與 is_deleted 都回報，字串與註解不干擾', () => {
  const sql = [
    '-- 建立訂單（這裡的 CREATE TABLE fake ( 不算）',
    'CREATE TABLE IF NOT EXISTS `orders` (',
    "  `id` BIGINT NOT NULL AUTO_INCREMENT COMMENT '識別碼',",
    "  `note` VARCHAR(200) NULL COMMENT '備註，可含逗號, 與括號(',",
    '  `OrderNo` VARCHAR(30) NOT NULL,',
    "  `is_deleted` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '舊式軟刪除',",
    "  `created_at` TIMESTAMP NOT NULL COMMENT '建立時間（UTC）',",
    '  PRIMARY KEY (`id`),',
    '  KEY `ix_orders_no` (`OrderNo`)',
    ') ENGINE=InnoDB;',
    '',
    'CREATE TABLE order_items (',
    "  id BIGINT NOT NULL COMMENT '識別碼',",
    "  created_at DATETIME(6) NOT NULL COMMENT '建立時間（UTC）',",
    "  updated_at DATETIME(6) NOT NULL COMMENT '更新時間（UTC）'",
    ") COMMENT='訂單明細';",
    '',
    "ALTER TABLE order_items ADD COLUMN qty INT NOT NULL, ADD INDEX ix_qty (qty), MODIFY COLUMN updated_at DATETIME(6) NOT NULL COMMENT '更新時間';",
  ].join('\n');
  const findings = checkDdl({ adapter: { include: ['db/**'] }, files: ['db/001_init.sql'], text: textOf({ 'db/001_init.sql': sql }) });
  assert.deepEqual(findings.map(finding => `${finding.line} ${finding.message.split('；')[0]}`), [
    '2 資料表 orders 缺少 COMMENT',
    '2 資料表 orders 缺少 updated_at',
    '5 欄位名稱 orders.OrderNo 須為 snake_case',
    '5 欄位 orders.OrderNo 缺少 COMMENT',
    '6 欄位 orders.is_deleted：軟刪除只用 deleted_at（NULL 代表未刪除），需要時加 deleted_by，不用 is_deleted',
    '7 時間欄位 orders.created_at 須為 DATETIME(6) 並存 UTC，目前是 TIMESTAMP',
    '18 欄位 order_items.qty 缺少 COMMENT',
  ]);
  assert.ok(findings.every(finding => finding.rule === 'ddl' && !finding.severity));
});

test('資料庫結構（EF Core migration）：檢查 CreateTable 與 AddColumn 的 comment、時間型別與命名，Designer 與快照不檢查', () => {
  const migration = [
    'public partial class Init : Migration',
    '{',
    '    protected override void Up(MigrationBuilder migrationBuilder)',
    '    {',
    '        migrationBuilder.CreateTable(',
    '            name: "orders",',
    '            columns: table => new',
    '            {',
    '                id = table.Column<long>(type: "bigint", nullable: false, comment: "識別碼")',
    '                    .Annotation("MySql:ValueGenerationStrategy", MySqlValueGenerationStrategy.IdentityColumn),',
    '                note = table.Column<string>(type: "varchar(200)", nullable: true)',
    '                    .Annotation("MySql:CharSet", "utf8mb4"),',
    '                created_at = table.Column<DateTime>(type: "datetime(6)", nullable: false, comment: "建立時間（UTC）"),',
    '                updated_at = table.Column<DateTime>(type: "datetime", nullable: false, comment: "更新時間（UTC）")',
    '            },',
    '            constraints: table =>',
    '            {',
    '                table.PrimaryKey("pk_orders", x => x.id);',
    '            });',
    '',
    '        migrationBuilder.AddColumn<string>(name: "ShipTo", table: "orders", type: "longtext", nullable: true, comment: "收件地址");',
    '        migrationBuilder.RenameColumn(name: "note", table: "orders", newName: "remark");',
    '    }',
    '}',
  ].join('\n');
  const designer = 'modelBuilder.Entity("Orders", b => { b.Property<string>("Note"); });\n';
  const findings = checkDdl({
    adapter: { include: ['Migrations/*.cs'] },
    files: ['Migrations/20260101000000_Init.cs', 'Migrations/20260101000000_Init.Designer.cs'],
    text: textOf({ 'Migrations/20260101000000_Init.cs': migration, 'Migrations/20260101000000_Init.Designer.cs': designer }),
  });
  assert.deepEqual(findings.map(finding => `${finding.line} ${finding.message.split('；')[0]}`), [
    '5 資料表 orders 缺少 COMMENT',
    '11 欄位 orders.note 缺少 COMMENT',
    '14 時間欄位 orders.updated_at 須為 DATETIME(6) 並存 UTC，目前是 datetime',
    '21 欄位名稱 orders.ShipTo 須為 snake_case',
  ]);
});

test('檔案行數：結尾換行不多算一行，超過上限只產生警告', () => {
  assert.equal(countLines(''), 0);
  assert.equal(countLines('a\nb\n'), 2);
  assert.equal(countLines('a\r\nb'), 2);
  const long = 'x\n'.repeat(101);
  const findings = checkFileLength({ adapter: { include: ['src/**'], maxLines: 100 }, files: ['src/long.ts', 'src/short.ts'], text: textOf({ 'src/long.ts': long, 'src/short.ts': 'x\n'.repeat(100) }) });
  assert.deepEqual(findings.map(finding => [finding.path, finding.severity]), [['src/long.ts', 'warning']]);
  assert.match(findings[0].message, /檔案有 101 行，超過單檔 100 行/);
});

test('引擎：警告不計入未通過、結束碼為 0，文字報告標示警告；區塊註解問題照常未通過', () => {
  const conventionsText = JSON.stringify({
    schemaVersion: 1, name: 'standards', version: '1.0.0',
    adapters: { 'file-length': { include: ['src/**'], maxLines: 100 }, 'block-comments': { include: ['src/**'] } },
  });
  const files: Record<string, string> = { 'src/long.ts': 'export const x = 1;\n'.repeat(120) };
  const run = (extra: Record<string, string> = {}) => {
    const all = { ...files, ...extra };
    return checkProject({ conventionsText, lockText: null, files: Object.keys(all), read: path => ({ text: all[path] }), changed: null });
  };
  const warned = run();
  const findings = warned.findings.filter(finding => finding.rule !== 'lock');
  assert.deepEqual(findings.map(finding => finding.rule), ['file-length']);
  assert.equal(warned.summary.warnings, 1);
  // 測試沒有建立 lock，lock 的問題另外計算；警告本身不增加 failed
  assert.equal(warned.summary.failed, warned.findings.filter(finding => finding.rule === 'lock').length);
  const report = buildReport({ result: { ...warned, findings, summary: { ...warned.summary, failed: 0 } }, commands: [], mode: 'full', toolVersion: '1.0.0' });
  assert.equal(exitCodeOf(report), 0);
  const text = formatText({ report, color: false });
  assert.match(text, /! 檔案行數（警告）  src\/long\.ts/);
  assert.match(text, /0 項未通過、0 項已核准、1 項警告/);
  const broken = run({ 'src/bad.ts': `/** 對應 src/**${end}*.ts ${end}\nexport const y = 1;\n` });
  assert.ok(broken.findings.some(finding => finding.rule === 'block-comments' && finding.path === 'src/bad.ts' && !finding.severity));
});

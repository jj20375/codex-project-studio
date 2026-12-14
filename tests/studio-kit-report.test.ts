/** @file 驗證報告組成、結束碼與文字輸出：已核准、過期例外、外部指令各狀態、色彩開關與略過清單上限。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineResult } from '../packages/studio-kit/src/engine';
import { buildReport, exitCodeOf, formatText, type CommandResult } from '../packages/studio-kit/src/report';
import { parseConventions, type Conventions } from '../packages/studio-kit/src/validation';

const conventions = parseConventions('{"schemaVersion":1,"name":"aspnet-api","version":"1.0.0"}').value as Conventions;

/** 建立引擎結果，測試只覆寫關心的欄位。 @param override 欄位。 @returns 引擎結果。 */
function result(override: Partial<EngineResult> = {}): EngineResult {
  return { conventions, configErrors: [], findings: [], skipped: [], staleExceptions: [], notes: [], summary: { files: 214, failed: 0, excepted: 0, warnings: 0, skipped: 2, unsupportedImports: 0 }, ...override };
}
/** 建立外部指令結果。 @param override 欄位。 @returns 指令結果。 */
function command(override: Partial<CommandResult>): CommandResult {
  return { id: 'build', name: '建置', run: 'dotnet build -warnaserror', status: 'passed', exitCode: 0, durationMs: 3200, outputTail: '', ...override };
}

test('結束碼：通過為 0、未核准問題或指令失敗為 1、設定錯誤為 2', () => {
  const ok = buildReport({ result: result(), commands: [command({})], mode: 'full', toolVersion: '1.0.0' });
  assert.equal(ok.ok, true);
  assert.equal(exitCodeOf(ok), 0);
  const excepted = result({ findings: [{ rule: 'naming', path: 'a.cs', message: '命名', exception: { reason: '沿用既有路徑', approvedBy: '工程主管' } }], summary: { ...result().summary, excepted: 1 } });
  assert.equal(exitCodeOf(buildReport({ result: excepted, commands: [], mode: 'full', toolVersion: '1.0.0' })), 0);
  const findings = result({ findings: [{ rule: 'naming', path: 'a.cs', message: '命名' }], summary: { ...result().summary, failed: 1 } });
  assert.equal(exitCodeOf(buildReport({ result: findings, commands: [], mode: 'full', toolVersion: '1.0.0' })), 1);
  assert.equal(exitCodeOf(buildReport({ result: result(), commands: [command({ status: 'not-found', exitCode: 127 })], mode: 'full', toolVersion: '1.0.0' })), 1);
  const config = buildReport({ result: { ...result(), conventions: null, configErrors: [{ path: 'name', message: '缺少' }] }, commands: [], mode: 'full', toolVersion: '1.0.0' });
  assert.equal(config.conventions, null);
  assert.equal(exitCodeOf(config), 2);
});

test('略過清單最多 300 筆', () => {
  const skipped = Array.from({ length: 301 }, (_, index) => ({ path: `f${index}`, reason: '超過 1 MiB' }));
  assert.equal(buildReport({ result: result({ skipped }), commands: [], mode: 'full', toolVersion: '1.0.0' }).skipped.length, 300);
});

test('文字輸出列出問題、已核准、過期例外、指令與摘要，關閉色彩時沒有色碼', () => {
  const report = buildReport({
    result: result({
      findings: [
        { rule: 'boundaries', path: 'src/Api/Controllers/OrdersController.cs', line: 5, layer: 'controllers', message: 'Controller 只能透過 service 取得資料（引用 MyApp.Infrastructure.Data）' },
        { rule: 'naming', path: 'src/Api/Controllers/HealthCheck.cs', message: '命名', exception: { reason: '沿用既有監控路徑', approvedBy: '工程主管' } },
      ],
      staleExceptions: [{ rule: 'naming', path: 'src/Old.cs' }],
      notes: ['未使用 git，已走訪資料夾並套用預設排除清單'],
      summary: { files: 214, failed: 1, excepted: 1, warnings: 0, skipped: 2, unsupportedImports: 3 },
    }),
    commands: [
      command({ id: 'format', name: '格式檢查', run: 'dotnet format --verify-no-changes' }),
      command({ status: 'failed', exitCode: 1, outputTail: Array.from({ length: 30 }, (_, index) => `第 ${index + 1} 行`).join('\n') }),
      command({ id: 'lint', name: '靜態檢查', run: 'ruff check .', status: 'not-found', exitCode: 127 }),
    ],
    mode: 'full',
    toolVersion: '1.0.0',
  });
  const text = formatText({ report, color: false });
  assert.ok(!text.includes('\u001b['));
  assert.match(text, /^studio check：aspnet-api 1\.0\.0（studio 1\.0\.0）\n/);
  assert.match(text, /✗ 依賴邊界  src\/Api\/Controllers\/OrdersController\.cs:5\n {4}Controller 只能透過 service 取得資料（引用 MyApp\.Infrastructure\.Data）/);
  assert.match(text, /• 已核准  src\/Api\/Controllers\/HealthCheck\.cs 命名（沿用既有監控路徑／工程主管）/);
  assert.match(text, /! 過期例外  src\/Old\.cs 命名/);
  assert.match(text, /✓ 格式檢查  dotnet format --verify-no-changes（3\.2 秒）/);
  assert.match(text, /✗ 建置  dotnet build -warnaserror（結束碼 1）/);
  assert.ok(text.includes('第 30 行') && !text.includes('第 10 行'));
  assert.match(text, /✗ 靜態檢查  找不到指令 ruff，請確認已安裝對應的開發工具/);
  assert.match(text, /結果：3 項未通過、1 項已核准、1 個過期例外；檢查 214 個檔案、略過 2 個、依賴檢查未支援 3 個\n$/);
  assert.ok(formatText({ report, color: true }).includes('\u001b[31m✗'));
});

test('設定錯誤時列出每個路徑並說明未執行檢查', () => {
  const report = buildReport({ result: { ...result(), conventions: null, configErrors: [{ path: 'naming[1].pattern', message: '不是合法的正規式' }] }, commands: [], mode: 'changed', toolVersion: '1.0.0' });
  const text = formatText({ report, color: false });
  assert.match(text, /^studio check：規範設定錯誤（studio 1\.0\.0，只檢查變動檔案）/);
  assert.match(text, /✗ 設定  naming\[1\]\.pattern\n {4}不是合法的正規式/);
  assert.match(text, /結果：規範設定有 1 個錯誤，未執行檢查\n$/);
});

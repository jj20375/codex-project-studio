/** @file 驗證 API 呼叫 runner 的 rpc：每個方法的逾時對應 runner 最壞耗時，專案方法的網路、逾時與解析失敗一律轉成固定繁中訊息，runner 提供的安全訊息原樣通過；以 fetch 與 AbortSignal.timeout 的 mock 驗證，不連線。 */
import assert from 'node:assert/strict';
import { before, test, type TestContext } from 'node:test';

/** 已載入的 runner 模組；環境變數必須先於 config 載入設定。 */
let runner: typeof import('../apps/api/src/runner');

before(async () => {
  for (const [key, value] of Object.entries({
    DB_PASSWORD: 'test', ADMIN_PASSWORD: 'test-password', SESSION_SECRET: 's'.repeat(32), RUNNER_SECRET: 'r'.repeat(32),
  })) process.env[key] ??= value;
  runner = await import('../apps/api/src/runner');
});

/** 記錄 AbortSignal.timeout 收到的毫秒數，其餘行為不變。 @param context 測試內容。 @returns 逾時毫秒紀錄。 */
function recordTimeouts({ context }: { context: TestContext }): number[] {
  const seen: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  context.mock.method(AbortSignal, 'timeout', (ms: number) => { seen.push(ms); return original(ms); });
  return seen;
}

/** 讓 fetch 依指定方式回應。 @param input 測試內容與回應行為。 */
function mockFetch({ context, respond }: { context: TestContext; respond: () => Response | Promise<Response> }) {
  context.mock.method(globalThis, 'fetch', async () => respond());
}

/** 專案方法與其逾時下限（秒）：必須涵蓋 runner 內部各步驟逾時總和。 */
const longMethods: Array<{ method: string; atLeastSeconds: number }> = [
  // git init 30 + lock/sync/check 各 120
  { method: 'runner/createProject', atLeastSeconds: 390 },
  { method: 'runner/verifyBlueprint', atLeastSeconds: 390 },
  // new --list 60 + 預覽 60 + --yes 120
  { method: 'runner/projectNew', atLeastSeconds: 240 },
];

test('rpc 逾時：建案、試建與新增功能的逾時涵蓋 runner 最壞耗時，其餘方法維持 65 秒', async context => {
  const seen = recordTimeouts({ context });
  mockFetch({ context, respond: () => Response.json({ ok: true }) });
  for (const { method, atLeastSeconds } of longMethods) {
    seen.length = 0;
    await runner.rpc({ method });
    assert.equal(seen.length, 1, method);
    assert.ok(seen[0] >= atLeastSeconds * 1000, `${method}：${seen[0]}`);
    assert.equal(seen[0], runner.rpcTimeoutMs(method));
  }
  for (const method of ['runner/projectCheck', 'runner/projectRecipes', 'account/read', 'turn/start', 'runner/preview']) {
    seen.length = 0;
    await runner.rpc({ method });
    assert.deepEqual(seen, [65_000], method);
  }
});

/** 五個專案方法。 */
const projectMethods = ['runner/createProject', 'runner/verifyBlueprint', 'runner/projectNew', 'runner/projectCheck', 'runner/projectRecipes'];

/** 斷言 promise 失敗且訊息精確等於預期，且不含英文網路錯誤原文。 @param input 工作與預期訊息。 */
async function rejectsWith({ run, message }: { run: Promise<unknown>; message: string }) {
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, message);
    assert.doesNotMatch(error.message, /fetch failed|aborted|Unexpected token|JSON/i);
    return true;
  });
}

test('專案方法：連線失敗顯示固定訊息，不露出 fetch failed', async context => {
  mockFetch({ context, respond: () => { throw new TypeError('fetch failed'); } });
  for (const method of projectMethods) await rejectsWith({ run: runner.rpc({ method }), message: 'Codex 執行器無法連線' });
});

test('專案方法：逾時顯示固定訊息；建案與新增功能提醒操作可能已完成並請執行架構驗收', async context => {
  mockFetch({ context, respond: () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); } });
  const writing = '執行器處理逾時，操作可能仍在背景完成，請稍後執行架構驗收確認專案狀態';
  for (const method of ['runner/createProject', 'runner/projectNew']) await rejectsWith({ run: runner.rpc({ method }), message: writing });
  for (const method of ['runner/verifyBlueprint', 'runner/projectCheck', 'runner/projectRecipes']) {
    await rejectsWith({ run: runner.rpc({ method }), message: '執行器處理逾時，請稍後再試' });
  }
  // 中止（AbortError）與讀取回應內文時逾時同樣處理
  mockFetch({ context, respond: () => { throw new DOMException('This operation was aborted', 'AbortError'); } });
  await rejectsWith({ run: runner.rpc({ method: 'runner/projectCheck' }), message: '執行器處理逾時，請稍後再試' });
});

test('專案方法：回應不是 JSON 顯示固定訊息', async context => {
  mockFetch({ context, respond: () => new Response('<html>Bad Gateway</html>', { status: 502 }) });
  for (const method of projectMethods) await rejectsWith({ run: runner.rpc({ method }), message: '執行器回應異常' });
  mockFetch({ context, respond: () => new Response('not json', { status: 200 }) });
  await rejectsWith({ run: runner.rpc({ method: 'runner/projectNew' }), message: '執行器回應異常' });
});

test('專案方法：runner 提供的安全訊息原樣通過，成功結果原樣回傳', async context => {
  mockFetch({ context, respond: () => Response.json({ message: '功能清單已變更，請重新預覽' }, { status: 400 }) });
  await rejectsWith({ run: runner.rpc({ method: 'runner/projectNew' }), message: '功能清單已變更，請重新預覽' });
  mockFetch({ context, respond: () => Response.json({ recipes: [] }) });
  assert.deepEqual(await runner.rpc({ method: 'runner/projectRecipes' }), { recipes: [] });
});

test('非專案方法：行為不變，網路錯誤與逾時維持原本的錯誤', async context => {
  mockFetch({ context, respond: () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(runner.rpc({ method: 'account/read' }), /fetch failed/);
  mockFetch({ context, respond: () => new Response('nope', { status: 502 }) });
  await assert.rejects(runner.rpc({ method: 'account/read' }), error => error instanceof SyntaxError);
  mockFetch({ context, respond: () => Response.json({}, { status: 500 }) });
  await assert.rejects(runner.rpc({ method: 'account/read' }), /Codex 執行器無法連線/);
});

/** @file 驗證 API 呼叫 runner 的 rpc：每個方法的逾時對應 runner 最壞耗時，長時間專案方法不使用 fetch（其 300 秒標頭逾時會先於 API 逾時），專案方法的網路、逾時與解析失敗一律轉成固定繁中訊息，runner 提供的安全訊息原樣通過；多數以 fetch 與 AbortSignal.timeout 的 mock 驗證，傳輸層本身只連線到測試啟動的本機伺服器（127.0.0.1）。 */
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test, type TestContext } from 'node:test';

/** 已載入的 runner 模組；環境變數必須先於 config 載入設定。 */
let runner: typeof import('../apps/api/src/runner');
/** 已載入的設定物件，測試中暫時改寫 RUNNER_URL 以連到本機測試伺服器。 */
let config: typeof import('../apps/api/src/config').config;

before(async () => {
  for (const [key, value] of Object.entries({
    DB_PASSWORD: 'test', ADMIN_PASSWORD: 'test-password', SESSION_SECRET: 's'.repeat(32), RUNNER_SECRET: 'r'.repeat(32),
  })) process.env[key] ??= value;
  runner = await import('../apps/api/src/runner');
  ({ config } = await import('../apps/api/src/config'));
  // 根層級的 before 會同時執行（Node 20 與 24 皆然），本機伺服器必須在同一個 hook 內於 config 載入後才建立
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => handle(request, response, Buffer.concat(chunks).toString('utf8')));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  originalUrl = config.RUNNER_URL;
  config.RUNNER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

/** 記錄 AbortSignal.timeout 收到的毫秒數，其餘行為不變。 @param context 測試內容。 @returns 逾時毫秒紀錄。 */
function recordTimeouts({ context }: { context: TestContext }): number[] {
  const seen: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  context.mock.method(AbortSignal, 'timeout', (ms: number) => { seen.push(ms); return original(ms); });
  return seen;
}

/** 讓全域 fetch 與長時間方法的傳輸層都依指定方式回應；同一個測試重複呼叫時只改寫實作，避免巢狀 mock 還原後殘留。 @param input 測試內容與回應行為。 */
function mockFetch({ context, respond }: { context: TestContext; respond: () => Response | Promise<Response> }) {
  /** 已被 mock 的函式可直接換實作。 */
  type Mocked = { mock?: { mockImplementation(implementation: () => Promise<Response>): void } };
  const implementation = async () => respond();
  for (const [owner, name] of [[globalThis, 'fetch'], [runner.transport, 'postLong']] as const) {
    const current = (owner as unknown as Record<string, Mocked>)[name];
    if (current.mock) current.mock.mockImplementation(implementation);
    else context.mock.method(owner as never, name as never, implementation as never);
  }
}

/** 專案方法與其逾時下限（秒）：必須涵蓋 runner 內部各步驟逾時總和。 */
const longMethods: Array<{ method: string; atLeastSeconds: number }> = [
  // git init 30 + lock/sync/check 各 120
  { method: 'runner/createProject', atLeastSeconds: 390 },
  { method: 'runner/verifyBlueprint', atLeastSeconds: 390 },
  // new --list 60 + 預覽 60 + --yes 120
  { method: 'runner/projectNew', atLeastSeconds: 240 },
  // 升級預覽 120 + 套用 180（含完整檢查）
  { method: 'runner/projectUpgrade', atLeastSeconds: 300 },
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
const projectMethods = ['runner/createProject', 'runner/verifyBlueprint', 'runner/projectNew', 'runner/projectUpgrade', 'runner/projectCheck', 'runner/projectRecipes'];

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
  for (const method of ['runner/createProject', 'runner/projectNew', 'runner/projectUpgrade']) await rejectsWith({ run: runner.rpc({ method }), message: writing });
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

test('專案方法：runner 回報的錯誤代碼放在 RunnerError.code，沒有代碼時為 undefined（fetch 路徑）', async context => {
  mockFetch({ context, respond: () => Response.json({ message: 'x', code: 'stale-digest' }, { status: 400 }) });
  await assert.rejects(runner.rpc({ method: 'runner/projectCheck' }), (error: unknown) => error instanceof runner.RunnerError && error.code === 'stale-digest' && error.message === 'x');
  mockFetch({ context, respond: () => Response.json({ message: 'x' }, { status: 400 }) });
  await assert.rejects(runner.rpc({ method: 'runner/projectCheck' }), (error: unknown) => error instanceof runner.RunnerError && error.code === undefined && error.message === 'x');
  // 不在已知清單內的代碼（即使是字串）一律忽略
  mockFetch({ context, respond: () => Response.json({ message: 'x', code: 'drop-everything' }, { status: 400 }) });
  await assert.rejects(runner.rpc({ method: 'runner/projectCheck' }), (error: unknown) => error instanceof runner.RunnerError && error.code === undefined && error.message === 'x');
  // 代碼不是字串時不採用
  mockFetch({ context, respond: () => Response.json({ message: 'x', code: 7 }, { status: 400 }) });
  await assert.rejects(runner.rpc({ method: 'runner/projectCheck' }), (error: unknown) => error instanceof runner.RunnerError && error.code === undefined);
});

test('專案方法：runner 回報的錯誤代碼放在 RunnerError.code（長時間傳輸 postLong 路徑）', async context => {
  mockFetch({ context, respond: () => Response.json({ message: 'x', code: 'stale-digest' }, { status: 400 }) });
  await assert.rejects(runner.rpc({ method: 'runner/projectNew' }), (error: unknown) => error instanceof runner.RunnerError && error.code === 'stale-digest' && error.message === 'x');
  mockFetch({ context, respond: () => Response.json({ message: 'x' }, { status: 400 }) });
  await assert.rejects(runner.rpc({ method: 'runner/projectNew' }), (error: unknown) => error instanceof runner.RunnerError && error.code === undefined && error.message === 'x');
});

test('非專案方法：行為不變，網路錯誤與逾時維持原本的錯誤', async context => {
  mockFetch({ context, respond: () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(runner.rpc({ method: 'account/read' }), /fetch failed/);
  mockFetch({ context, respond: () => new Response('nope', { status: 502 }) });
  await assert.rejects(runner.rpc({ method: 'account/read' }), error => error instanceof SyntaxError);
  mockFetch({ context, respond: () => Response.json({}, { status: 500 }) });
  await assert.rejects(runner.rpc({ method: 'account/read' }), /Codex 執行器無法連線/);
});

test('傳輸層分流：長時間方法不用 fetch（預設 300 秒標頭逾時），其餘方法不用 node:http 傳輸', async context => {
  const used: string[] = [];
  context.mock.method(globalThis, 'fetch', async () => { used.push('fetch'); return Response.json({ ok: true }); });
  context.mock.method(runner.transport, 'postLong', async () => { used.push('long'); return Response.json({ ok: true }); });
  for (const { method } of longMethods) await runner.rpc({ method });
  assert.deepEqual(used, Array(longMethods.length).fill('long'));
  used.length = 0;
  for (const method of ['runner/projectCheck', 'runner/projectRecipes', 'account/read', 'turn/start', 'runner/preview', 'runner/localFile']) await runner.rpc({ method });
  assert.deepEqual(used, Array(6).fill('fetch'));
});

/** 本機測試伺服器收到請求時的處理方式；每個測試自行設定。 */
let handle: (request: IncomingMessage, response: ServerResponse, body: string) => void = () => undefined;
/** 本機測試伺服器，只監聽 127.0.0.1。 */
let server: Server;
/** 測試前的 RUNNER_URL，供還原。 */
let originalUrl: string;

after(async () => {
  config.RUNNER_URL = originalUrl;
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
});

/** 讓 API 逾時縮短為指定毫秒，避免測試等待真實的分鐘級逾時。 @param input 測試內容與毫秒。 */
function shortenTimeout({ context, ms }: { context: TestContext; ms: number }) {
  const original = AbortSignal.timeout.bind(AbortSignal);
  context.mock.method(AbortSignal, 'timeout', () => original(ms));
}

test('長時間方法的真實傳輸：送出含中文的 JSON 與共享金鑰，標頭延遲仍可收到結果', async () => {
  let seen = { path: '', secret: '', type: '', length: '', body: '' };
  handle = (request, response, body) => {
    seen = { path: request.url ?? '', secret: String(request.headers['x-runner-secret']), type: String(request.headers['content-type']), length: String(request.headers['content-length']), body };
    setTimeout(() => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, 名稱: '範例' })), 300);
  };
  const result = await runner.rpc({ method: 'runner/createProject', params: { name: '專案' } });
  assert.deepEqual(result, { ok: true, 名稱: '範例' });
  assert.equal(seen.path, '/rpc');
  assert.equal(seen.secret, config.RUNNER_SECRET);
  assert.equal(seen.type, 'application/json');
  assert.equal(seen.length, String(Buffer.byteLength(seen.body)));
  assert.deepEqual(JSON.parse(seen.body), { method: 'runner/createProject', params: { name: '專案' } });
});

test('長時間方法的真實傳輸：標頭遲遲未回，由 API 逾時中止並顯示固定訊息', async context => {
  shortenTimeout({ context, ms: 200 });
  handle = (_request, response) => { setTimeout(() => response.writeHead(200).end('{}'), 3000).unref(); };
  const started = Date.now();
  await rejectsWith({ run: runner.rpc({ method: 'runner/createProject' }), message: '執行器處理逾時，操作可能仍在背景完成，請稍後執行架構驗收確認專案狀態' });
  await rejectsWith({ run: runner.rpc({ method: 'runner/verifyBlueprint' }), message: '執行器處理逾時，請稍後再試' });
  assert.ok(Date.now() - started < 2500, '應在 API 逾時當下中止，不等伺服器');
});

test('長時間方法的真實傳輸：標頭已回但內文中途停住，同樣以逾時處理', async context => {
  shortenTimeout({ context, ms: 300 });
  handle = (_request, response) => { response.writeHead(200, { 'Content-Type': 'application/json' }); response.write('{"ok":'); };
  await rejectsWith({ run: runner.rpc({ method: 'runner/projectNew' }), message: '執行器處理逾時，操作可能仍在背景完成，請稍後執行架構驗收確認專案狀態' });
});

test('長時間方法的真實傳輸：runner 的安全訊息、非 JSON 回應與連線失敗各自對應固定訊息', async () => {
  handle = (_request, response) => { response.writeHead(409, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message: '功能清單已變更，請重新預覽' })); };
  await rejectsWith({ run: runner.rpc({ method: 'runner/projectNew' }), message: '功能清單已變更，請重新預覽' });
  handle = (_request, response) => { response.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message: 'x', code: 'stale-digest' })); };
  await assert.rejects(runner.rpc({ method: 'runner/projectNew' }), (error: unknown) => error instanceof runner.RunnerError && error.code === 'stale-digest' && error.message === 'x');
  handle = (_request, response) => { response.writeHead(502, { 'Content-Type': 'text/html' }).end('<html>Bad Gateway</html>'); };
  await rejectsWith({ run: runner.rpc({ method: 'runner/verifyBlueprint' }), message: '執行器回應異常' });
  const closed = createServer();
  await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve));
  const port = (closed.address() as AddressInfo).port;
  await new Promise<void>(resolve => closed.close(() => resolve()));
  const original = config.RUNNER_URL;
  config.RUNNER_URL = `http://127.0.0.1:${port}`;
  try { await rejectsWith({ run: runner.rpc({ method: 'runner/createProject' }), message: 'Codex 執行器無法連線' }); }
  finally { config.RUNNER_URL = original; }
});

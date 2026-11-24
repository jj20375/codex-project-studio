/** @file 以子程序啟動真實的 runner HTTP 服務，驗證專案方法的路由、金鑰驗證、參數驗證與錯誤對應；只使用暫存資料夾與 loopback 隨機連接埠，結束時一定終止子程序。 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildTestStudio, readTree } from './blueprint-test-utils';

/** 範本來源資料夾。 */
const source = 'tests/fixtures/studio-kit/nest-recipes';
/** 建案時由 runner 產生、不可由藍圖提供的檔案。 */
const generated = ['.studio/lock.json', '.studio/studio.mjs', '.studio/hooks'];
/** 測試用內部金鑰（至少 32 字元）。 */
const secret = 'test-secret-'.repeat(4);
/** 通用的內部錯誤訊息。 */
const internalMessage = '無法完成專案操作，請稍後再試';

/** 子程序、基底網址與暫存資料夾。 */
let child: ChildProcess | undefined;
let base = '';
let temp = '';
/** 子程序 stderr，啟動失敗時用來診斷。 */
let stderr = '';

/** 取得目前可用的 loopback 連接埠。 @returns 連接埠。 */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

before(async () => {
  const studio = await buildTestStudio();
  temp = await mkdtemp(join(tmpdir(), 'runner-http-'));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['--import', 'tsx', 'apps/runner/src/main.ts'], {
    env: {
      PATH: process.env.PATH, RUNNER_SECRET: secret, RUNNER_HOST: '127.0.0.1', RUNNER_PORT: String(port),
      WORKSPACE_DIR: join(temp, 'workspace'), CODEX_STATE_DIR: join(temp, 'codex'), STUDIO_BIN: studio,
      STUDIO_TRUSTED_TYPESCRIPT_DIR: process.env.STUDIO_TRUSTED_TYPESCRIPT_DIR,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr?.on('data', chunk => { stderr += String(chunk); });
  let exited = false;
  child.once('exit', () => { exited = true; });
  // 有上限的健康檢查輪詢：最多約 20 秒，子程序提前結束就立刻失敗
  for (let attempt = 0; attempt < 200; attempt++) {
    if (exited) throw new Error(`runner 啟動失敗：${stderr}`);
    try { if ((await fetch(`${base}/health`)).ok) return; } catch { /* 尚未開始監聽 */ }
    await new Promise(done => setTimeout(done, 100));
  }
  throw new Error(`runner 啟動逾時：${stderr}`);
});

after(async () => {
  if (child && child.exitCode === null) {
    const closed = new Promise(done => child!.once('exit', done));
    child.kill('SIGTERM');
    await closed;
  }
  if (temp) await rm(temp, { recursive: true, force: true });
});

/** 呼叫 runner RPC。 @param input 方法、參數與金鑰（預設為正確金鑰）。 @returns 狀態碼與 JSON 本文。 */
async function rpc({ method, params, token = secret }: { method: string; params: unknown; token?: string }) {
  const response = await fetch(`${base}/rpc`, { method: 'POST', headers: { 'x-runner-secret': token, 'content-type': 'application/json' }, body: JSON.stringify({ method, params }) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : {} };
}

test('沒有或錯誤的金鑰回 401', async () => {
  assert.equal((await rpc({ method: 'runner/projectCheck', params: { sessionId: randomUUID() }, token: 'x'.repeat(48) })).status, 401);
  const response = await fetch(`${base}/rpc`, { method: 'POST', body: '{}' });
  assert.equal(response.status, 401);
});

test('createProject 與 projectCheck 透過 HTTP 成功', async () => {
  const sessionId = randomUUID();
  const created = await rpc({ method: 'runner/createProject', params: { sessionId, files: await readTree({ dir: source, exclude: generated }) } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.ok((created.body.files as number) > 0);
  const checked = await rpc({ method: 'runner/projectCheck', params: { sessionId } });
  assert.equal(checked.status, 200, JSON.stringify(checked.body));
  assert.equal(checked.body.ok, true);
  const recipes = await rpc({ method: 'runner/projectRecipes', params: { sessionId } });
  assert.equal(recipes.status, 200);
  assert.ok((recipes.body.recipes as Array<{ id: string }>).some(recipe => recipe.id === 'api-module'));
  const preview = await rpc({ method: 'runner/projectNew', params: { sessionId, recipe: 'api-module', name: 'orders' } });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.match(preview.body.digest as string, /^[0-9a-f]{64}$/);
});

test('參數不合法回 400 與通用訊息，不洩漏 schema 細節或路徑', async () => {
  for (const [method, params] of [
    ['runner/projectCheck', { sessionId: 'not-a-uuid' }],
    ['runner/projectCheck', { sessionId: randomUUID(), extra: 1 }],
    ['runner/projectRecipes', {}],
    ['runner/projectNew', { sessionId: randomUUID(), recipe: 'Api', name: 'x' }],
    ['runner/projectNew', { sessionId: randomUUID(), recipe: 'api-module', name: 'x', params: { route: 5 } }],
    ['runner/projectUpgrade', { sessionId: randomUUID(), files: [{ path: 'apps/x.ts', text: 'x' }] }],
    ['runner/projectUpgrade', { sessionId: randomUUID(), files: [{ path: '.studio/conventions.json', text: '{}' }], digest: 'nope' }],
  ] as const) {
    const result = await rpc({ method, params });
    assert.equal(result.status, 400, `${method} ${JSON.stringify(params)}`);
    const text = JSON.stringify(result.body);
    assert.doesNotMatch(text, /zod|invalid_|expected|schema|\/|\\/i, text);
    assert.equal(typeof result.body.message, 'string');
  }
});

test('SafeError 的訊息原樣回傳', async () => {
  const result = await rpc({ method: 'runner/projectCheck', params: { sessionId: randomUUID() } });
  assert.equal(result.status, 400);
  assert.equal(result.body.message, '找不到有效的專案工作區');
});

test('runner/projectUpgrade 預覽成功；預覽過期的回應才帶 stale-digest 代碼，其他 SafeError 沒有 code 欄位', async () => {
  const sessionId = randomUUID();
  const created = await rpc({ method: 'runner/createProject', params: { sessionId, files: await readTree({ dir: source, exclude: generated }) } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const files = (await readTree({ dir: join(source, '.studio') })).map(file => ({ path: `.studio/${file.path}`, text: file.text }));
  const preview = await rpc({ method: 'runner/projectUpgrade', params: { sessionId, files } });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.match((preview.body.digest as string), /^[0-9a-f]{64}$/);
  assert.equal((preview.body.report as { applied: boolean }).applied, false);
  const stale = await rpc({ method: 'runner/projectUpgrade', params: { sessionId, files, digest: 'a'.repeat(64) } });
  assert.equal(stale.status, 400);
  assert.deepEqual(stale.body, { message: '升級清單已變更，請重新預覽', code: 'stale-digest' });
  const missing = await rpc({ method: 'runner/projectUpgrade', params: { sessionId: randomUUID(), files } });
  assert.equal(missing.status, 400);
  assert.deepEqual(missing.body, { message: '找不到有效的專案工作區' });
  assert.equal('code' in missing.body, false);
});

test('非預期的內部錯誤回通用訊息，不含路徑', async () => {
  // session 位置被一般檔案佔用時 mkdir 會丟出帶路徑的系統錯誤
  const sessionId = randomUUID();
  await writeFile(join(temp, 'workspace', sessionId), 'x');
  const result = await rpc({ method: 'runner/createProject', params: { sessionId, files: [{ path: 'a.txt', text: 'x' }] } });
  assert.equal(result.status, 500);
  assert.equal(result.body.message, internalMessage);
});

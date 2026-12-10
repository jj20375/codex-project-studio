/** @file 刪除範本：有藍圖專案時拒絕且不改任何資料；舊式範本聊天改為一般聊天並中斷範本資料夾連接；已發布版本一併刪除；本機檔案服務失敗時不動資料庫。資料庫與外部服務都以替身取代。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';

/** 測試用的暫存根目錄（API 資料夾在這裡）。 */
let temp: string;
/** 已載入的 API 模組；環境變數必須先於 config 載入設定。 */
let api: Awaited<ReturnType<typeof load>>;

/** 設定環境變數後才載入 API 模組。 @returns 測試用到的模組。 */
async function load() {
  const { config } = await import('../apps/api/src/config');
  const db = await import('../apps/api/src/db');
  const { deleteTemplate } = await import('../apps/api/src/template-removal');
  const { releasesDirectory } = await import('../apps/api/src/blueprints');
  return { config, ...db, deleteTemplate, releasesDirectory };
}

before(async () => {
  temp = await mkdtemp(join(tmpdir(), 'template-removal-'));
  for (const [key, value] of Object.entries({
    DB_PASSWORD: 'test', ADMIN_PASSWORD: 'test-password', SESSION_SECRET: 's'.repeat(32),
    RUNNER_SECRET: 'r'.repeat(32), LOCAL_FILES_SECRET: 'l'.repeat(32), DATA_DIR: join(temp, 'api'), WORKSPACE_DIR: temp,
  })) process.env[key] = value;
  api = await load();
});
after(async () => { await rm(temp, { recursive: true, force: true }); });

/** 範本資料夾。 */
const root = '/Users/me/projects/quote-system';
/** 範本識別碼。 */
const templateId = '11111111-1111-4111-8111-111111111111';

/** 本機檔案服務的替身紀錄。 */
interface HostCalls { disconnected: string[] }

/**
 * 準備替身：範本、聊天、交易與本機檔案服務；每個聊天連著範本資料夾與另一個資料夾。
 * @param input 測試內容、聊天設定與本機檔案服務是否失敗。
 * @returns 範本、聊天、本機檔案服務的呼叫紀錄與資料庫動作紀錄。
 */
function stubs({ context, sessions, hostFails = false }: { context: TestContext; sessions: Array<{ id: string; blueprint?: boolean }>; hostFails?: boolean }) {
  const actions: string[] = [];
  const template = api.Template.build({ id: templateId, name: '報價系統', root, excludes: [], capabilities: {}, version: 1 });
  context.mock.method(template, 'destroy', async () => { actions.push('destroy'); });
  context.mock.method(api.Template, 'findByPk', async () => template);
  const rows = sessions.map(({ id, blueprint }) => {
    const session = api.Session.build({ id, templateId, title: '聊天', model: 'm', effort: 'medium', selection: { catalogVersion: '1.3.0', templateVersion: 1, capabilities: [], ...(blueprint ? { blueprint: { name: 'x', version: '1.0.0', digest: 'd' } } : {}) } });
    context.mock.method(session, 'update', async (values: Record<string, unknown>) => { actions.push(`update ${id} ${JSON.stringify(values)}`); });
    return session;
  });
  context.mock.method(api.Session, 'findAll', async () => rows);
  context.mock.method(api.database, 'transaction', async (work: (transaction: unknown) => Promise<void>) => work({}));
  const calls: HostCalls = { disconnected: [] };
  context.mock.method(globalThis, 'fetch', async (url: string | URL, options: RequestInit) => {
    assert.ok(String(url).startsWith(api.config.LOCAL_FILES_URL));
    if (hostFails) return Response.json({ message: '本機檔案服務離線' }, { status: 503 });
    const { method, input } = JSON.parse(String(options.body));
    if (method === 'connections') return Response.json([{ id: `${input.sessionId}-template`, root }, { id: `${input.sessionId}-other`, root: '/Users/me/other' }]);
    if (method === 'disconnect') { calls.disconnected.push(input.connectionId); return Response.json({ success: true }); }
    throw new Error('未預期的方法：' + method);
  });
  return { template, calls, actions };
}

test('有以藍圖建立的專案時拒絕刪除，資料庫與連接都不變', async context => {
  const { calls, actions } = stubs({ context, sessions: [{ id: 'a' }, { id: 'b', blueprint: true }] });
  await assert.rejects(api.deleteTemplate(templateId), /1 個專案以這個範本的藍圖建立/);
  assert.deepEqual(calls.disconnected, []);
  assert.deepEqual(actions, []);
});

test('舊式範本聊天改為一般聊天，只中斷範本資料夾的連接；範本與已發布版本一併刪除', async context => {
  const { calls, actions } = stubs({ context, sessions: [{ id: 'a' }, { id: 'b' }] });
  const releases = api.releasesDirectory(templateId);
  await mkdir(releases, { recursive: true });
  await writeFile(join(releases, '1.0.0.json'), '{}');
  assert.deepEqual(await api.deleteTemplate(templateId), { detached: 2 });
  assert.deepEqual(calls.disconnected, ['a-template', 'b-template'], '其他資料夾的連接保留');
  assert.deepEqual(actions, ['update a {"templateId":null,"selection":null}', 'update b {"templateId":null,"selection":null}', 'destroy']);
  await assert.rejects(stat(releases), { code: 'ENOENT' });
});

test('沒有聊天使用的範本直接刪除；本機檔案服務失敗時不動資料庫', async context => {
  const unused = stubs({ context, sessions: [] });
  assert.deepEqual(await api.deleteTemplate(templateId), { detached: 0 });
  assert.deepEqual(unused.actions, ['destroy']);
  context.mock.restoreAll();
  const offline = stubs({ context, sessions: [{ id: 'a' }], hostFails: true });
  await assert.rejects(api.deleteTemplate(templateId));
  assert.deepEqual(offline.actions, [], '連接沒中斷前不改資料庫');
});

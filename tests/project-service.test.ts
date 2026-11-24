/** @file 驗證 WorkspaceService 的專案操作（建案、功能範本、功能骨架、驗收）如何呼叫 runner、如何加鎖與轉換錯誤；runner 以 fetch mock 取代，資料庫模型以 mock 取代，測試只操作暫存資料。 */
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, before, test, type TestContext } from 'node:test';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { LocalFiles } from '../scripts/local-files/store.mjs';
import { buildTestStudio } from './blueprint-test-utils';

/** 範例藍圖資料夾。 */
const sample = 'blueprints/astro-nestjs';
/** runner 對功能預覽過期的訊息；API 只看錯誤代碼，不比對這段文字。 */
const staleMessage = '功能清單已變更，請重新預覽';
/** 一個有效的 64 位十六進位指紋，用於套用功能。 */
const digest = 'a'.repeat(64);
/** 所有測試共用的暫存根目錄。 */
let temp: string;
/** 已載入的模組；環境變數必須先於 config 載入設定。 */
let api: Awaited<ReturnType<typeof load>>;

/** 設定環境變數後才載入 API 模組。 @returns 測試用到的模組。 */
async function load() {
  const { config } = await import('../apps/api/src/config');
  const { Template, Session, Job, Message } = await import('../apps/api/src/db');
  const { WorkspaceService } = await import('../apps/api/src/workspace.service');
  const blueprints = await import('../apps/api/src/blueprints');
  const projects = await import('../apps/api/src/project-blueprints');
  const { transport } = await import('../apps/api/src/runner');
  const runner = await import('../apps/runner/src/project-builder');
  const { SafeError } = await import('../apps/runner/src/studio-runner');
  return { config, Template, Session, Job, Message, WorkspaceService, transport, ...blueprints, ...projects, runner, SafeError };
}

before(async () => {
  await buildTestStudio();
  temp = await realpath(await mkdtemp(join(tmpdir(), 'project-service-')));
  // runner 的試建暫存資料夾改到私有位置，避免與其他測試互相干擾
  await mkdir(join(temp, 'tmp'));
  process.env.TMPDIR = join(temp, 'tmp');
  for (const [key, value] of Object.entries({
    DB_PASSWORD: 'test', ADMIN_PASSWORD: 'test-password', SESSION_SECRET: 's'.repeat(32),
    RUNNER_SECRET: 'r'.repeat(32), LOCAL_FILES_SECRET: 'l'.repeat(32), DATA_DIR: join(temp, 'api'), WORKSPACE_DIR: temp,
  })) process.env[key] = value;
  api = await load();
});
after(async () => { await rm(temp, { recursive: true, force: true }); });

/** 一次 runner RPC 呼叫的紀錄。 */
interface Call {
  /** runner 方法名稱。 */ method: string;
  /** 送出的參數。 */ params: Record<string, unknown>;
}
/** 處理一次 runner 呼叫；回傳值成為結果，丟出錯誤會回 400 與該訊息（與 runner 的安全錯誤相同）。 */
type Handler = (call: Call) => unknown | Promise<unknown>;

/** 模擬 runner 與本機檔案服務，記錄每次 runner 呼叫；未指定 handler 時 verifyBlueprint／createProject 走真實函式。 @param input 測試內容與選用的 handler。 @returns 呼叫紀錄。 */
function mockRunner({ context, handler }: { context: TestContext; handler?: Handler }) {
  const calls: Call[] = [];
  const host = new LocalFiles(join(temp, 'state'));
  /** 長時間專案方法走傳輸層、其餘走全域 fetch，兩者共用同一個模擬。 */
  const respond = async (url: string | URL, options: RequestInit) => {
    const address = String(url);
    const request = JSON.parse(String(options.body));
    if (address.startsWith(api.config.LOCAL_FILES_URL)) return Response.json(await host.handle(request.method, request.input));
    if (address !== api.config.RUNNER_URL + '/rpc') throw new Error('未預期的請求：' + address);
    const call = { method: request.method as string, params: (request.params ?? {}) as Record<string, unknown> };
    calls.push(call);
    try {
      if (handler) {
        const result = await handler(call);
        if (result !== undefined) return Response.json(result);
      }
      if (call.method === 'runner/verifyBlueprint') return Response.json(await api.runner.verifyBlueprint({ value: call.params }));
      if (call.method === 'runner/createProject') return Response.json(await api.runner.createProject({ workspace: temp, value: call.params }));
      if (call.method === 'model/list') return Response.json({ data: [{ model: 'm1', displayName: 'M1', supportedReasoningEfforts: [{ reasoningEffort: 'medium' }], defaultReasoningEffort: 'medium', isDefault: true }], nextCursor: null });
    } catch (error) {
      const message = error instanceof api.SafeError ? error.message : error instanceof z.ZodError ? '專案操作的參數不正確' : error instanceof Error ? error.message : '失敗';
      return Response.json({ message, ...(error instanceof api.SafeError && error.code ? { code: error.code } : {}) }, { status: 400 });
    }
    throw new Error('未預期的 runner 方法：' + call.method);
  };
  context.mock.method(globalThis, 'fetch', respond);
  context.mock.method(api.transport, 'postLong', ({ url, init }: { url: string; init: { body: string } }) => respond(url, init));
  return calls;
}

/** 讓 WorkspaceService 讀到指定的聊天，並可設定工作佇列內容；不連資料庫。 @param input 聊天資料，以及 Job.count 與最新 Job 的模擬值。 @returns 聊天模型。 */
function mockSession({ context, locked = true, pending = 0, latest = null }: { context: TestContext; locked?: boolean; pending?: number; latest?: string | null }) {
  const id = randomUUID();
  const selection = { catalogVersion: '1', templateVersion: 1, capabilities: [], ...(locked ? { blueprint: { name: 'demo-portal', version: '1.0.0', digest: 'b'.repeat(64) } } : {}) };
  const session = api.Session.build({ id, templateId: randomUUID(), selection });
  context.mock.method(api.Session, 'findByPk', async (value: string) => value === id ? session : null);
  context.mock.method(api.Message, 'findAll', async () => []);
  context.mock.method(api.Job, 'findAll', async () => []);
  context.mock.method(api.Job, 'count', async () => pending);
  context.mock.method(api.Job, 'findOne', async () => latest ? { state: latest } : null);
  return session;
}

/** 以內部欄位讀取專案操作鎖，驗證預覽不加鎖而套用會加鎖。 @param service 要檢查的服務。 @returns ticking 與此聊天是否在 projectOperations。 */
function lockState({ service, id }: { service: InstanceType<typeof api.WorkspaceService>; id: string }) {
  return { ticking: Reflect.get(service, 'ticking') as boolean, operating: (Reflect.get(service, 'projectOperations') as Set<string>).has(id) };
}

/** 準備一個已發布的範例藍圖，供建案測試使用。 @param context 測試內容。 @returns 範本識別碼與已發布版本。 */
async function publishedSample(context: TestContext) {
  const templateId = randomUUID();
  const root = join(temp, 'source-' + templateId);
  await cp(sample, root, { recursive: true });
  const template = api.Template.build({ id: templateId, name: '範例藍圖', root, excludes: [], capabilities: {}, version: 1 });
  context.mock.method(api.Template, 'findByPk', async () => template);
  const draft = await api.readBlueprintDraft(templateId);
  await api.publishBlueprint({ id: templateId, digest: draft.digest });
  return { templateId, version: draft.manifest.version };
}

test('建案：以 runner/createProject 寫入檔案，快照只留名稱、版本與指紋（沒有 rules）', async context => {
  const calls = mockRunner({ context });
  const { templateId, version } = await publishedSample(context);
  const options = { templateId, version, name: 'demo-portal', selected: ['public-site'] };
  const plan = await api.planProject(options);
  /** 建案後取得的聊天紀錄，create 以 build 取代寫資料庫。 */
  let created: InstanceType<typeof api.Session> | undefined;
  context.mock.method(api.Session, 'create', async (values: Record<string, unknown>) => { created = api.Session.build(values); return created; });
  calls.length = 0;

  const service = new api.WorkspaceService();
  const session = await service.createSession({ title: '新專案', model: 'm1', effort: 'medium', templateId, capabilities: ['public-site'], blueprint: { version, name: 'demo-portal', digest: plan.rendered.digest } });
  assert.equal(session, created);
  const call = calls.find(entry => entry.method === 'runner/createProject');
  assert.ok(call, '必須呼叫 runner/createProject');
  assert.deepEqual(Object.keys(call.params).sort(), ['files', 'sessionId']);
  assert.equal(call.params.sessionId, session.id);
  assert.deepEqual(call.params.files, plan.rendered.files);
  assert.ok(!calls.some(entry => entry.method === 'runner/writeBlueprint'));
  assert.deepEqual(session.selection?.blueprint, { name: 'demo-portal', version, digest: plan.release.digest });
  assert.ok(!('rules' in (session.selection?.blueprint ?? {})));
});

test('建案：runner 建立失敗時刪除聊天並以 400 回傳 runner 的安全訊息；清單過期回 409', async context => {
  const message = '藍圖建置失敗：範例訊息';
  const calls = mockRunner({ context, handler: call => { if (call.method === 'runner/createProject') throw new Error(message); } });
  const { templateId, version } = await publishedSample(context);
  const plan = await api.planProject({ templateId, version, name: 'demo-portal', selected: [] });
  /** 追蹤被刪除的聊天。 */
  let destroyed = 0;
  context.mock.method(api.Session, 'create', async (values: Record<string, unknown>) => {
    const row = api.Session.build(values);
    context.mock.method(row, 'destroy', async () => { destroyed += 1; });
    return row;
  });
  const service = new api.WorkspaceService();
  const input = { title: '新專案', model: 'm1', effort: 'medium', templateId, capabilities: [], blueprint: { version, name: 'demo-portal', digest: plan.rendered.digest } };
  await assert.rejects(service.createSession(input), (error: unknown) => error instanceof BadRequestException && error.message === message);
  assert.equal(destroyed, 1);
  assert.ok(calls.some(entry => entry.method === 'runner/createProject'));

  const before = calls.length;
  await assert.rejects(service.createSession({ ...input, blueprint: { ...input.blueprint, digest: 'c'.repeat(64) } }), (error: unknown) => error instanceof ConflictException);
  assert.ok(!calls.slice(before).some(entry => entry.method === 'runner/createProject'), '清單過期時不建立專案');
  assert.equal(destroyed, 1);
});

test('功能範本清單：透傳 runner 的 recipes 與 errors；沒有鎖定藍圖或找不到聊天時給清楚錯誤', async context => {
  const result = { recipes: [{ id: 'api-module', name: 'API 模組', description: '說明', params: [] }], errors: [{ recipe: 'x', message: '壞掉' }] };
  const calls = mockRunner({ context, handler: call => call.method === 'runner/projectRecipes' ? result : undefined });
  const session = mockSession({ context });
  const service = new api.WorkspaceService();
  assert.deepEqual(await service.projectRecipes(session.id), result);
  assert.deepEqual(calls, [{ method: 'runner/projectRecipes', params: { sessionId: session.id } }]);

  await assert.rejects(service.projectRecipes(randomUUID()), (error: unknown) => error instanceof NotFoundException);
  const plain = mockSession({ context, locked: false });
  await assert.rejects(service.projectRecipes(plain.id), (error: unknown) => error instanceof BadRequestException && /沒有鎖定架構藍圖/.test(error.message));
  assert.equal(calls.length, 1, '沒有鎖定藍圖時不呼叫 runner');
});

test('功能骨架預覽：直接透傳 runner 報告且不加鎖，即使有進行中的任務也可預覽', async context => {
  const service = new api.WorkspaceService();
  const preview = { report: { files: ['apps/api/src/billing.module.ts'] }, digest };
  const session = mockSession({ context, pending: 1 });
  const states: Array<ReturnType<typeof lockState>> = [];
  const calls = mockRunner({ context, handler: call => { states.push(lockState({ service, id: session.id })); return call.method === 'runner/projectNew' ? preview : undefined; } });
  // 即使有人持有鎖，預覽仍可進行
  Reflect.set(service, 'ticking', true);
  assert.deepEqual(await service.projectFeature({ id: session.id, value: { recipe: 'api-module', name: 'billing', params: { withTests: true } } }), preview);
  Reflect.set(service, 'ticking', false);
  assert.deepEqual(calls, [{ method: 'runner/projectNew', params: { sessionId: session.id, recipe: 'api-module', name: 'billing', params: { withTests: true } } }]);
  assert.ok(!('digest' in calls[0].params), '預覽不帶 digest');
  assert.deepEqual(states, [{ ticking: true, operating: false }], '預覽自己不加 projectOperations');

  // params 預設為空物件
  await service.projectFeature({ id: session.id, value: { recipe: 'api-module', name: 'billing' } });
  assert.deepEqual(calls[1].params, { sessionId: session.id, recipe: 'api-module', name: 'billing', params: {} });
  assert.deepEqual(states[1], { ticking: false, operating: false });
});

test('功能骨架套用：帶 digest 呼叫 runner、期間加鎖、成功後通知畫面更新並釋放鎖', async context => {
  const service = new api.WorkspaceService();
  const session = mockSession({ context });
  const applied = { report: { files: ['a.ts'] }, digest };
  const states: Array<ReturnType<typeof lockState>> = [];
  const calls = mockRunner({ context, handler: call => { states.push(lockState({ service, id: session.id })); return call.method === 'runner/projectNew' ? applied : undefined; } });
  const events: unknown[] = [];
  const subscription = service.events.subscribe(event => events.push(event.data));
  try {
    assert.deepEqual(await service.projectFeature({ id: session.id, value: { recipe: 'api-module', name: 'billing', params: {}, digest } }), applied);
  } finally { subscription.unsubscribe(); }
  assert.deepEqual(calls, [{ method: 'runner/projectNew', params: { sessionId: session.id, recipe: 'api-module', name: 'billing', params: {}, digest } }]);
  assert.deepEqual(states, [{ ticking: true, operating: true }]);
  assert.deepEqual(events, [{ type: 'refresh', sessionId: session.id }]);
  assert.deepEqual(lockState({ service, id: session.id }), { ticking: false, operating: false });
});

test('功能骨架套用：有進行中、排隊、執行中任務或最新任務被取消時拒絕，且不呼叫 runner、鎖會釋放', async context => {
  const service = new api.WorkspaceService();
  const value = { recipe: 'api-module', name: 'billing', params: {}, digest };
  for (const scenario of [{ pending: 1, latest: 'running' }, { pending: 0, latest: 'cancelled' }]) {
    const session = mockSession({ context, ...scenario });
    const calls = mockRunner({ context });
    await assert.rejects(service.projectFeature({ id: session.id, value }), (error: unknown) => error instanceof ConflictException && /任務停止/.test(error.message), JSON.stringify(scenario));
    assert.equal(calls.length, 0, JSON.stringify(scenario));
    assert.deepEqual(lockState({ service, id: session.id }), { ticking: false, operating: false });
    context.mock.restoreAll();
  }
  // 已有其他任務或專案操作持有鎖時也拒絕
  const session = mockSession({ context });
  const calls = mockRunner({ context });
  Reflect.set(service, 'ticking', true);
  await assert.rejects(service.projectFeature({ id: session.id, value }), (error: unknown) => error instanceof ConflictException);
  Reflect.set(service, 'ticking', false);
  assert.equal(calls.length, 0);
  assert.equal(lockState({ service, id: session.id }).ticking, false);
});

test('功能骨架套用：runner 回報預覽過期為 409，其他 runner 失敗為 400 並帶 runner 的安全訊息，兩者都釋放鎖', async context => {
  const service = new api.WorkspaceService();
  const session = mockSession({ context });
  /** 下一次 projectNew 要丟出的錯誤。 */
  let failure: Error = new api.SafeError(staleMessage, 'stale-digest');
  mockRunner({ context, handler: call => { if (call.method === 'runner/projectNew') throw failure; } });
  const value = { recipe: 'api-module', name: 'billing', params: {}, digest };
  await assert.rejects(service.projectFeature({ id: session.id, value }), (error: unknown) => error instanceof ConflictException && error.getStatus() === 409 && error.message === staleMessage);
  assert.deepEqual(lockState({ service, id: session.id }), { ticking: false, operating: false });
  // 訊息與過期訊息相同但沒有代碼：不再比對文字，視為一般失敗（400）
  failure = new api.SafeError(staleMessage);
  await assert.rejects(service.projectFeature({ id: session.id, value }), (error: unknown) => error instanceof BadRequestException && error.getStatus() === 400 && error.message === staleMessage);
  assert.deepEqual(lockState({ service, id: session.id }), { ticking: false, operating: false });
  failure = new Error('找不到此功能範本');
  await assert.rejects(service.projectFeature({ id: session.id, value }), (error: unknown) => error instanceof BadRequestException && error.getStatus() === 400 && error.message === failure.message);
  assert.deepEqual(lockState({ service, id: session.id }), { ticking: false, operating: false });
  // 預覽時的 runner 失敗同樣轉為 400
  await assert.rejects(service.projectFeature({ id: session.id, value: { recipe: 'api-module', name: 'billing', params: {} } }), (error: unknown) => error instanceof BadRequestException && error.message === failure.message);
});

test('功能骨架：輸入先經 zod 驗證，沒有鎖定藍圖的聊天不能使用', async context => {
  const service = new api.WorkspaceService();
  const session = mockSession({ context });
  const calls = mockRunner({ context });
  for (const bad of [{}, { recipe: 'api-module' }, { recipe: 'Api Module', name: 'x' }, { recipe: 'api-module', name: 'x', params: { 'Bad-Key': 'v' } }, { recipe: 'api-module', name: 'x', params: { ok: 3 } }, { recipe: 'api-module', name: 'x', digest: 'xyz' }, { recipe: 'api-module', name: 'x', generator: 'old' }]) {
    await assert.rejects(service.projectFeature({ id: session.id, value: bad }), BadRequestException, JSON.stringify(bad));
  }
  const plain = mockSession({ context, locked: false });
  await assert.rejects(service.projectFeature({ id: plain.id, value: { recipe: 'api-module', name: 'x' } }), (error: unknown) => error instanceof BadRequestException && /沒有鎖定架構藍圖/.test(error.message));
  await assert.rejects(service.projectFeature({ id: plain.id, value: { recipe: 'api-module', name: 'x', digest } }), BadRequestException);
  assert.equal(calls.length, 0);
  assert.deepEqual(lockState({ service, id: plain.id }), { ticking: false, operating: false });
});

test('驗收：透傳 runner/projectCheck 的報告；runner 失敗時回 400 並使用「無法完成架構驗收」訊息，不洩漏內部資訊', async context => {
  const service = new api.WorkspaceService();
  const session = mockSession({ context });
  const report = { ok: false, findings: [{ rule: 'naming', path: 'src/a.ts' }] };
  const calls = mockRunner({ context, handler: call => call.method === 'runner/projectCheck' ? report : undefined });
  assert.deepEqual(await service.auditProject(session.id), report);
  assert.deepEqual(calls, [{ method: 'runner/projectCheck', params: { sessionId: session.id } }]);

  context.mock.restoreAll();
  const failing = mockSession({ context });
  mockRunner({ context, handler: () => { throw new Error('ENOENT: /srv/secret/path'); } });
  await assert.rejects(service.auditProject(failing.id), (error: unknown) => {
    assert.ok(error instanceof BadRequestException);
    assert.match(error.message, /無法完成架構驗收/);
    assert.ok(!error.message.includes('/srv'), '不可洩漏路徑');
    return true;
  });

  context.mock.restoreAll();
  const plain = mockSession({ context, locked: false });
  const none = mockRunner({ context });
  await assert.rejects(service.auditProject(plain.id), (error: unknown) => error instanceof BadRequestException && /沒有鎖定架構藍圖/.test(error.message));
  await assert.rejects(service.auditProject(randomUUID()), (error: unknown) => error instanceof NotFoundException);
  assert.equal(none.length, 0);
});

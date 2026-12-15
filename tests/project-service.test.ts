/** @file 驗證 WorkspaceService 的專案操作（建案、功能範本、功能骨架、驗收）如何呼叫 runner、如何加鎖與轉換錯誤；runner 以 fetch mock 取代，資料庫模型以 mock 取代，測試只操作暫存資料。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, before, test, type TestContext } from 'node:test';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { LocalFiles } from '../scripts/local-files/store.mjs';
import { buildTestStudio } from './blueprint-test-utils';

/** 沙盒執行的替身：一律成功，讓試建的檢查指令都視為通過（實際沙盒行為在 runner-blueprint-commands.test.ts 驗證）。 */
const passingExec = async () => ({ exitCode: 0, stdout: '', stderr: '' });

/** 範例藍圖資料夾。 */
const sample = 'blueprints/astro-nestjs';
/** 升級測試的目標版本：範例藍圖的下一個次版號，範例藍圖本身升版時不用跟著改。 */
const nextVersion = (JSON.parse(readFileSync(join(sample, 'architecture.blueprint.json'), 'utf8')) as { version: string }).version
  .replace(/^(\d+)\.(\d+)\.\d+$/, (_, major: string, minor: string) => `${major}.${Number(minor) + 1}.0`);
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
  const upgrade = await import('../apps/runner/src/project-upgrade');
  const updates = await import('../apps/api/src/blueprint-updates');
  return { config, Template, Session, Job, Message, WorkspaceService, transport, ...blueprints, ...projects, runner, SafeError, upgrade, ...updates };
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
      if (call.method === 'runner/verifyBlueprint') return Response.json(await api.runner.verifyBlueprint({ value: call.params, exec: passingExec }));
      if (call.method === 'runner/createProject') return Response.json(await api.runner.createProject({ workspace: temp, value: call.params }));
      if (call.method === 'runner/projectUpgrade') return Response.json(await api.upgrade.runUpgrade({ workspace: temp, value: call.params }));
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
  return { templateId, version: draft.manifest.version, root };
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

/** 發布下一個藍圖版本：manifest 與 conventions.json 的版本一併改為目標版本，並可再修改範本資料夾。 @param input 範本、資料夾、版本與修改函式。 */
async function publishNext({ templateId, root, version, mutate }: { templateId: string; root: string; version: string; mutate?: (root: string) => Promise<void> }) {
  const manifestFile = join(root, 'architecture.blueprint.json');
  await writeFile(manifestFile, JSON.stringify({ ...JSON.parse(await readFile(manifestFile, 'utf8')), version }, null, 2));
  const conventionsFile = join(root, '.studio/conventions.json');
  await writeFile(conventionsFile, JSON.stringify({ ...JSON.parse(await readFile(conventionsFile, 'utf8')), version }, null, 2));
  await mutate?.(root);
  const draft = await api.readBlueprintDraft(templateId);
  await api.publishBlueprint({ id: templateId, digest: draft.digest });
}

/** 以已發布版本建立鎖定藍圖的聊天，快照指紋取自真實發布內容；update 預設只記錄不連資料庫。 @param input 範本、版本、工作佇列狀態與可指定的聊天識別碼。 @returns 聊天與 update 的呼叫紀錄。 */
async function upgradeSession({ context, templateId, version, pending = 0, latest = null, id = randomUUID() }: { context: TestContext; templateId: string; version: string; pending?: number; latest?: string | null; id?: string }) {
  const release = await api.loadBlueprint({ id: templateId, version });
  const selection = { catalogVersion: release.published.catalogVersion, templateVersion: release.published.templateVersion, capabilities: ['public-site'], blueprint: { name: 'demo-portal', version, digest: release.digest } };
  const session = api.Session.build({ id, templateId, selection });
  context.mock.method(api.Session, 'findByPk', async (value: string) => value === id ? session : null);
  context.mock.method(api.Message, 'findAll', async () => []);
  context.mock.method(api.Job, 'findAll', async () => []);
  context.mock.method(api.Job, 'count', async () => pending);
  context.mock.method(api.Job, 'findOne', async () => latest ? { state: latest } : null);
  /** 套用成功時寫回的資料；模擬資料庫的 update。 */
  const updates: Array<Record<string, unknown>> = [];
  context.mock.method(session, 'update', async (values: Record<string, unknown>) => { updates.push(values); session.set(values); return session; });
  return { session, updates, release };
}

test('升級預覽：只送 .studio 規範、功能範本與規範宣告的固定檔（目標版本、含開發準則），不加鎖、不寫快照，即使有進行中的任務也可預覽', async context => {
  const service = new api.WorkspaceService();
  let sessionId = '';
  const states: Array<ReturnType<typeof lockState>> = [];
  const calls = mockRunner({ context, handler: call => {
    if (call.method !== 'runner/projectUpgrade') return undefined;
    states.push(lockState({ service, id: sessionId }));
    return { report: { applied: false, errors: [], files: [], sync: [] }, digest };
  } });
  const { templateId, version, root } = await publishedSample(context);
  await publishNext({ templateId, root, version: nextVersion });
  const { session, updates } = await upgradeSession({ context, templateId, version, pending: 1, latest: 'running' });
  sessionId = session.id;
  const result = await service.upgradeProject({ id: session.id, value: { version: nextVersion } });
  const call = calls.find(entry => entry.method === 'runner/projectUpgrade');
  assert.ok(call);
  assert.deepEqual(Object.keys(call.params).sort(), ['files', 'sessionId']);
  assert.equal(call.params.sessionId, session.id);
  const files = call.params.files as Array<{ path: string; text: string }>;
  assert.ok(files.length > 1);
  assert.ok(files.every(file => !file.text.includes('{{projectName}}')));
  const conventions = JSON.parse(files.find(file => file.path === '.studio/conventions.json')!.text) as { version: string; guidelines: unknown[]; fixed: string[] };
  assert.ok(files.every(file => file.path === '.studio/conventions.json' || file.path.startsWith('.studio/recipes/') || conventions.fixed.includes(file.path)), files.map(file => file.path).join());
  assert.ok(conventions.fixed.length > 0 && conventions.fixed.every(path => files.some(file => file.path === path)), '規範宣告的固定檔都要帶入');
  assert.equal(conventions.version, nextVersion);
  assert.ok(conventions.guidelines.length > 0, '所選能力的開發準則必須注入');
  assert.equal(result.digest, digest);
  assert.ok(Array.isArray(result.addedCapabilities) && Array.isArray(result.removedCapabilities));
  assert.deepEqual(states, [{ ticking: false, operating: false }]);
  assert.equal(updates.length, 0, '預覽不寫快照');
});

test('升級版本與輸入：目標不高於快照回 400 且不呼叫 runner；不存在的版本 404；格式錯誤與多餘欄位 400；沒有鎖定藍圖的聊天 400', async context => {
  const service = new api.WorkspaceService();
  const calls = mockRunner({ context });
  const { templateId, version, root } = await publishedSample(context);
  await publishNext({ templateId, root, version: nextVersion });
  const { session } = await upgradeSession({ context, templateId, version });
  for (const target of [version, '1.0.0']) {
    await assert.rejects(service.upgradeProject({ id: session.id, value: { version: target } }), (error: unknown) => error instanceof BadRequestException && error.message === '只能升級到比目前更新的藍圖版本', target);
  }
  await assert.rejects(service.upgradeProject({ id: session.id, value: { version: '9.9.9' } }), (error: unknown) => error instanceof NotFoundException);
  for (const value of [{ version: '2.2' }, { version: nextVersion, digest: 'xyz' }, { version: nextVersion, extra: 1 }, {}]) {
    await assert.rejects(service.upgradeProject({ id: session.id, value }), (error: unknown) => error instanceof BadRequestException, JSON.stringify(value));
  }
  assert.ok(!calls.some(entry => entry.method === 'runner/projectUpgrade'), '前面的拒絕都不能呼叫 runner');
  const unlocked = mockSession({ context, locked: false });
  await assert.rejects(service.upgradeProject({ id: unlocked.id, value: { version: nextVersion } }), (error: unknown) => error instanceof BadRequestException && /沒有鎖定架構藍圖/.test(error.message));
});

test('升級套用成功：期間加鎖，成功後以目標版本更新聊天快照並通知畫面，鎖釋放', async context => {
  const service = new api.WorkspaceService();
  let sessionId = '';
  const states: Array<ReturnType<typeof lockState>> = [];
  const calls = mockRunner({ context, handler: call => {
    if (call.method !== 'runner/projectUpgrade') return undefined;
    states.push(lockState({ service, id: sessionId }));
    return { report: { applied: true, errors: [] }, digest };
  } });
  const { templateId, version, root } = await publishedSample(context);
  await publishNext({ templateId, root, version: nextVersion });
  const { session, updates } = await upgradeSession({ context, templateId, version });
  sessionId = session.id;
  const expected = await api.planProjectUpgrade({ session, version: nextVersion });
  const release = await api.loadBlueprint({ id: templateId, version: nextVersion });
  const events: unknown[] = [];
  const subscription = service.events.subscribe(event => events.push(event.data));
  try {
    const result = await service.upgradeProject({ id: session.id, value: { version: nextVersion, digest } });
    assert.equal(result.report.applied, true);
  } finally { subscription.unsubscribe(); }
  const call = calls.find(entry => entry.method === 'runner/projectUpgrade');
  assert.equal(call?.params.digest, digest);
  assert.deepEqual(states, [{ ticking: true, operating: true }]);
  assert.equal(updates.length, 1);
  const selection = updates[0].selection as { blueprint: unknown; capabilities: string[] };
  assert.deepEqual(selection.blueprint, { name: 'demo-portal', version: nextVersion, digest: release.digest });
  assert.deepEqual(selection.capabilities, expected.selection.capabilities);
  assert.deepEqual(events, [{ type: 'refresh', sessionId: session.id }]);
  assert.deepEqual(lockState({ service, id: session.id }), { ticking: false, operating: false });
});

test('升級套用：有排隊或執行中任務、最新任務被取消、已有其他操作持有鎖時拒絕，不呼叫 runner，鎖釋放', async context => {
  const service = new api.WorkspaceService();
  const calls = mockRunner({ context });
  const { templateId, version, root } = await publishedSample(context);
  await publishNext({ templateId, root, version: nextVersion });
  const value = { version: nextVersion, digest };
  for (const scenario of [{ pending: 1, latest: 'running' }, { pending: 0, latest: 'cancelled' }]) {
    const { session } = await upgradeSession({ context, templateId, version, ...scenario });
    await assert.rejects(service.upgradeProject({ id: session.id, value }), (error: unknown) => error instanceof ConflictException && error.message === '請在任務停止後再升級藍圖', JSON.stringify(scenario));
    assert.deepEqual(lockState({ service, id: session.id }), { ticking: false, operating: false });
  }
  const { session } = await upgradeSession({ context, templateId, version });
  Reflect.set(service, 'ticking', true);
  await assert.rejects(service.upgradeProject({ id: session.id, value }), (error: unknown) => error instanceof ConflictException);
  Reflect.set(service, 'ticking', false);
  assert.ok(!calls.some(entry => entry.method === 'runner/projectUpgrade'));
});

test('升級套用失敗：預覽過期（錯誤代碼）為 409，一般失敗為 400 並帶 runner 的安全訊息，兩者都不寫快照、釋放鎖；同訊息但沒有代碼只算一般失敗', async context => {
  const service = new api.WorkspaceService();
  let failure: Error = new api.SafeError('升級清單已變更，請重新預覽', 'stale-digest');
  mockRunner({ context, handler: call => { if (call.method === 'runner/projectUpgrade') throw failure; } });
  const { templateId, version, root } = await publishedSample(context);
  await publishNext({ templateId, root, version: nextVersion });
  const { session, updates } = await upgradeSession({ context, templateId, version });
  const value = { version: nextVersion, digest };
  await assert.rejects(service.upgradeProject({ id: session.id, value }), (error: unknown) => error instanceof ConflictException && error.getStatus() === 409 && error.message === '升級清單已變更，請重新預覽');
  failure = new api.SafeError('升級清單已變更，請重新預覽');
  await assert.rejects(service.upgradeProject({ id: session.id, value }), (error: unknown) => error instanceof BadRequestException && error.getStatus() === 400);
  failure = new api.SafeError('專案規範與鎖定不一致');
  await assert.rejects(service.upgradeProject({ id: session.id, value }), (error: unknown) => error instanceof BadRequestException && error.message === '專案規範與鎖定不一致');
  // 預覽時的 runner 失敗同樣轉為 400
  await assert.rejects(service.upgradeProject({ id: session.id, value: { version: nextVersion } }), (error: unknown) => error instanceof BadRequestException && error.message === '專案規範與鎖定不一致');
  assert.equal(updates.length, 0);
  assert.deepEqual(lockState({ service, id: session.id }), { ticking: false, operating: false });
});

test('升級套用：已寫入但報告附有錯誤（例如寫入後核對不一致）時仍更新藍圖紀錄並把錯誤帶回畫面', async context => {
  const service = new api.WorkspaceService();
  const errors = [{ path: '(升級)', message: '升級結果與預覽不一致，請執行架構驗收確認專案狀態' }];
  mockRunner({ context, handler: call => call.method === 'runner/projectUpgrade' ? { report: { applied: true, errors }, digest } : undefined });
  const { templateId, version, root } = await publishedSample(context);
  await publishNext({ templateId, root, version: nextVersion });
  const { session, updates } = await upgradeSession({ context, templateId, version });
  const result = await service.upgradeProject({ id: session.id, value: { version: nextVersion, digest } });
  assert.equal(result.report.applied, true);
  assert.deepEqual(result.report.errors, errors, '錯誤要帶回畫面，不能丟掉');
  assert.equal(updates.length, 1, '專案已被寫入，藍圖紀錄必須跟著更新');
  assert.deepEqual(lockState({ service, id: session.id }), { ticking: false, operating: false });
});

test('升級套用：runner 回報未寫入（applied:false）時不更新快照；寫入後更新快照失敗回 400 提示重新執行，仍通知畫面並釋放鎖', async context => {
  const service = new api.WorkspaceService();
  /** 下一次 runner 回報的 applied。 */
  let applied = false;
  mockRunner({ context, handler: call => call.method === 'runner/projectUpgrade' ? { report: { applied, errors: applied ? [] : [{ path: 'x', message: 'm' }] }, digest } : undefined });
  const { templateId, version, root } = await publishedSample(context);
  await publishNext({ templateId, root, version: nextVersion });
  const { session, updates } = await upgradeSession({ context, templateId, version });
  const value = { version: nextVersion, digest };
  const result = await service.upgradeProject({ id: session.id, value });
  assert.equal(result.report.applied, false);
  assert.equal(updates.length, 0);
  // 寫入成功但資料庫更新失敗
  applied = true;
  context.mock.method(session, 'update', async () => { throw new Error('db down'); });
  const events: unknown[] = [];
  const subscription = service.events.subscribe(event => events.push(event.data));
  try {
    await assert.rejects(service.upgradeProject({ id: session.id, value }), (error: unknown) => error instanceof BadRequestException && /專案已升級，但無法更新聊天的藍圖紀錄/.test(error.message) && !/db down/.test(error.message));
  } finally { subscription.unsubscribe(); }
  assert.deepEqual(events, [{ type: 'refresh', sessionId: session.id }]);
  assert.deepEqual(lockState({ service, id: session.id }), { ticking: false, operating: false });
});

test('升級（真實串接）：建案 v1 → 發布下一版 → 預覽與套用走真實 runner，專案規範升級、檢查通過、快照更新；再升級同一版本被拒', async context => {
  const service = new api.WorkspaceService();
  mockRunner({ context });
  const { templateId, version, root } = await publishedSample(context);
  const plan = await api.planProject({ templateId, version, name: 'demo-portal', selected: ['public-site'] });
  const sessionId = randomUUID();
  await api.runner.createProject({ workspace: temp, value: { sessionId, files: plan.rendered.files } });
  await publishNext({ templateId, root, version: nextVersion, mutate: async dir => {
    const file = join(dir, '.studio/recipes/ui-component/recipe.json');
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), description: '新版的元件範本' }, null, 2));
  } });
  const { session, updates } = await upgradeSession({ context, templateId, version, id: sessionId });
  const preview = await service.upgradeProject({ id: sessionId, value: { version: nextVersion } });
  const paths = (preview.report.files as Array<{ path: string }>).map(file => file.path);
  assert.ok(paths.includes('.studio/conventions.json'), paths.join());
  assert.ok(paths.includes('.studio/recipes/ui-component/recipe.json'), paths.join());
  const applied = await service.upgradeProject({ id: sessionId, value: { version: nextVersion, digest: preview.digest } });
  assert.equal(applied.report.applied, true, JSON.stringify(applied.report.errors));
  assert.equal((applied.report.check as { ok: boolean } | null)?.ok, true, JSON.stringify(applied.report.check));
  assert.equal(JSON.parse(await readFile(join(temp, sessionId, 'project/.studio/conventions.json'), 'utf8')).version, nextVersion);
  assert.equal(updates.length, 1);
  assert.equal((session.selection?.blueprint as { version: string }).version, nextVersion);
  await assert.rejects(service.upgradeProject({ id: sessionId, value: { version: nextVersion } }), (error: unknown) => error instanceof BadRequestException && error.message === '只能升級到比目前更新的藍圖版本');
});

test('outdatedProjects：只列出版本落後的藍圖專案，數字比較版本，依範本名稱與標題排序，略過沒有快照、沒有最新版本與已是最新的專案', () => {
  const sessions = [
    { id: 'a', title: 'B 專案', templateId: 't1', blueprintVersion: '2.9.0' },
    { id: 'b', title: 'A 專案', templateId: 't1', blueprintVersion: '2.10.0' },
    { id: 'c', title: '落後的另一範本', templateId: 't2', blueprintVersion: '1.0.0' },
    { id: 'd', title: '一般聊天', templateId: null, blueprintVersion: null },
    { id: 'e', title: '範本聊天沒有藍圖', templateId: 't1', blueprintVersion: null },
    { id: 'f', title: '範本沒有發布版本', templateId: 't3', blueprintVersion: '1.0.0' },
    { id: 'g', title: '比最新還新', templateId: 't1', blueprintVersion: '3.0.0' },
  ];
  const result = api.outdatedProjects({
    sessions, templateNames: new Map([['t1', 'A 範本'], ['t2', 'B 範本']]),
    latest: new Map([['t1', '2.10.0'], ['t2', '1.1.0']]),
  });
  assert.deepEqual(result.map(item => [item.sessionId, item.current, item.latest, item.templateName]), [
    ['a', '2.9.0', '2.10.0', 'A 範本'],
    ['c', '1.0.0', '1.1.0', 'B 範本'],
  ]);
});

test('latestBlueprintVersion：取最新的可用版本，舊格式發布檔略過，沒有發布資料時為 null', async context => {
  mockRunner({ context });
  const { templateId, version, root } = await publishedSample(context);
  assert.equal(await api.latestBlueprintVersion(templateId), version);
  await publishNext({ templateId, root, version: '2.10.0' });
  await publishNext({ templateId, root, version: '2.9.0' });
  assert.equal(await api.latestBlueprintVersion(templateId), '2.10.0', '數字比較，2.10.0 比 2.9.0 新');
  await writeFile(join(api.config.DATA_DIR, 'blueprints', templateId, '9.9.9.json'), JSON.stringify({ manifest: { version: '9.9.9', files: ['AGENTS.md'], modules: {}, generators: [], rules: {} }, files: [], published: { items: [] } }));
  assert.equal(await api.latestBlueprintVersion(templateId), '2.10.0', '舊格式的 9.9.9 不能當作最新版本');
  assert.equal(await api.latestBlueprintVersion(randomUUID()), null);
  // 格式判斷有快取（以修改時間與大小為鍵）：檔案內容改變後必須重新判斷，不能沿用舊結果
  const old = join(api.config.DATA_DIR, 'blueprints', templateId, '9.9.9.json');
  await writeFile(old, JSON.stringify({ manifest: { version: '9.9.9', files: ['.studio/conventions.json'], modules: {}, generators: [], rules: {} }, files: [], published: { items: [] }, padding: 'x'.repeat(50) }));
  assert.equal(await api.latestBlueprintVersion(templateId), '9.9.9', '檔案改成目前格式後要重新判斷');
  await rm(old);
  assert.equal(await api.latestBlueprintVersion(templateId), '2.10.0', '檔案不見了就略過');
});

test('listOutdatedProjects：只列出落後的藍圖專案；範本發布資料讀取失敗只略過該範本', async context => {
  mockRunner({ context });
  const { templateId, version, root } = await publishedSample(context);
  await publishNext({ templateId, root, version: nextVersion });
  const otherTemplate = randomUUID();
  const make = (title: string, template: string | null, blueprintVersion: string | null) => api.Session.build({
    id: randomUUID(), title, templateId: template,
    selection: blueprintVersion ? { catalogVersion: '1', templateVersion: 1, capabilities: [], blueprint: { name: 'n', version: blueprintVersion, digest: 'b'.repeat(64) } } : null,
  });
  const rows = [make('落後', templateId, version), make('最新', templateId, nextVersion), make('一般聊天', null, null), make('沒有發布資料的範本', otherTemplate, '1.0.0')];
  context.mock.method(api.Session, 'findAll', async () => rows);
  context.mock.method(api.Template, 'findAll', async () => [api.Template.build({ id: templateId, name: '範例藍圖' }), api.Template.build({ id: otherTemplate, name: '空範本' })]);
  const result = await api.listOutdatedProjects();
  assert.equal(result.outdated.length, 1);
  assert.deepEqual({ ...result.outdated[0] }, { sessionId: rows[0].id, title: '落後', templateId, templateName: '範例藍圖', current: version, latest: nextVersion });
});

test('發布前試建：規範的 name 使用 {{projectName}} 時也能通過（試建以示範代號展開，與建案一致）', async context => {
  mockRunner({ context });
  const templateId = randomUUID();
  const root = join(temp, 'source-' + templateId);
  await cp(sample, root, { recursive: true });
  const conventionsFile = join(root, '.studio/conventions.json');
  await writeFile(conventionsFile, JSON.stringify({ ...JSON.parse(await readFile(conventionsFile, 'utf8')), name: '{{projectName}}' }, null, 2));
  const template = api.Template.build({ id: templateId, name: '佔位符藍圖', root, excludes: [], capabilities: {}, version: 1 });
  context.mock.method(api.Template, 'findByPk', async () => template);
  const preview = await api.previewBlueprint(templateId);
  assert.ok(preview.recipes.length > 0, '試建應通過並列出功能範本');
  const draft = await api.readBlueprintDraft(templateId);
  await api.publishBlueprint({ id: templateId, digest: draft.digest });
  const plan = await api.planProject({ templateId, version: draft.manifest.version, name: 'demo-portal', selected: ['public-site'] });
  const conventions = JSON.parse(plan.rendered.files.find(file => file.path === '.studio/conventions.json')!.text) as { name: string };
  assert.equal(conventions.name, 'demo-portal', '建案時才換成真正的專案代號');
});

test('withoutManagedBlock：去掉 studio sync 的管理區塊與多出的空行；沒有區塊或標記不成對時原樣回傳', () => {
  const block = '<!-- studio:begin 由 studio sync 產生，請勿手動修改 -->\n## 專案規範\n- 規則\n<!-- studio:end -->';
  assert.equal(api.withoutManagedBlock(`# 手寫\n\n${block}\n`).trimEnd(), '# 手寫');
  assert.equal(api.withoutManagedBlock(`前\n\n${block}\n\n後\n`), '前\n\n後\n');
  assert.equal(api.withoutManagedBlock(`${block}\n\n# 手寫在區塊後面\n`).trim(), '# 手寫在區塊後面', 'studio sync 把區塊放在文件最前面');
  assert.equal(api.withoutManagedBlock('# 沒有區塊\n'), '# 沒有區塊\n');
  const unpaired = '<!-- studio:begin x -->\n沒有結束標記\n';
  assert.equal(api.withoutManagedBlock(unpaired), unpaired);
  const spaced = '```\na\n\n\n\nb\n```\n';
  assert.equal(api.withoutManagedBlock(`${block}\n\n${spaced}`), spaced, '只整理區塊兩側緊鄰的空行，文件其他地方的連續空行不能被壓縮');
});

test('版本比較：專案內 AGENTS.md 只多了 studio sync 的管理區塊時不算「工作區已修改」，手寫內容被改才算', async context => {
  mockRunner({ context });
  const { templateId, version, root } = await publishedSample(context);
  const plan = await api.planProject({ templateId, version, name: 'demo-portal', selected: ['public-site'] });
  const sessionId = randomUUID();
  await api.runner.createProject({ workspace: temp, value: { sessionId, files: plan.rendered.files } });
  await publishNext({ templateId, root, version: nextVersion, mutate: async dir => {
    await writeFile(join(dir, 'AGENTS.md'), (await readFile(join(dir, 'AGENTS.md'), 'utf8')) + '\n- 新版補充的專案慣例\n');
  } });
  const { session } = await upgradeSession({ context, templateId, version, id: sessionId });
  const agents = (result: Awaited<ReturnType<typeof api.compareProjectBlueprint>>) => result.changes.find(change => change.path === 'AGENTS.md');
  const first = agents(await api.compareProjectBlueprint({ session, version: nextVersion }));
  assert.equal(first?.kind, 'changed');
  assert.equal(first?.locallyChanged, false, '只有 sync 管理區塊的差異不應標成工作區已修改');
  const file = join(temp, sessionId, 'project/AGENTS.md');
  await writeFile(file, '# 工程師自己改過的手寫內容\n\n' + (await readFile(file, 'utf8')));
  assert.equal(agents(await api.compareProjectBlueprint({ session, version: nextVersion }))?.locallyChanged, true);
  await writeFile(file, (await readFile(file, 'utf8')).replace('# 工程師自己改過的手寫內容\n\n', '').replace(/\n/g, '\r\n'));
  assert.equal(agents(await api.compareProjectBlueprint({ session, version: nextVersion }))?.locallyChanged, false, '只有換行字元不同（CRLF）不算工作區已修改');
  await writeFile(file, '# 沒有區塊的手寫文件\r\n');
  assert.equal(agents(await api.compareProjectBlueprint({ session, version: nextVersion }))?.locallyChanged, true);
});

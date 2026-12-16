/** @file 檢查能力目錄的一致性，以及相依、互斥、範本覆寫與取消影響的解析結果。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalog, capabilitiesById, defaultSelection, effectiveCatalog, levelProblems, resolveDataModel, resolveSelection, scopeToBlueprint } from '../apps/api/src/capability-catalog';
import { dependentsOf } from '../apps/web/src/components/capabilitySelection';

test('目錄的代號唯一，依賴與互斥都指向存在的項目且互斥為雙向', () => {
  const ids = catalog.map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const item of catalog) {
    for (const id of [...item.requires, ...item.conflicts]) assert.ok(ids.includes(id), `${item.id} 指向不存在的 ${id}`);
    for (const id of item.requires) assert.ok(ids.indexOf(id) < ids.indexOf(item.id), `${id} 應排在 ${item.id} 之前`);
    for (const id of item.conflicts) assert.ok(catalog.find(row => row.id === id)?.conflicts.includes(item.id), `${item.id} 與 ${id} 的互斥應雙向宣告`);
    assert.ok(item.rules.length > 0 && item.verification.length > 0, `${item.id} 需有規範與驗證`);
  }
});
test('必要規範一律啟用，勾選權限會連帶加入登入與稽核並說明原因', () => {
  const result = resolveSelection({ selected: ['permissions'] });
  for (const id of ['naming-zh', 'semantic-comments', 'data-naming', 'layering-contracts', 'reusable-ui', 'auth-login', 'audit-log', 'permissions']) assert.ok(result.capabilities.includes(id), id);
  assert.deepEqual(result.added.find(entry => entry.id === 'audit-log'), { id: 'audit-log', requiredBy: 'permissions' });
  assert.deepEqual([result.conflicts, result.unavailable], [[], []]);
});
test('間接依賴逐層展開，結果依目錄順序排列', () => {
  const result = resolveSelection({ selected: ['chunked-upload'] });
  assert.deepEqual(result.capabilities.filter(id => catalog.find(item => item.id === id)?.group !== 'rules'), ['auth-login', 'audit-log', 'permissions', 'controlled-files', 'chunked-upload', 'db-mariadb']);
});
test('入口拓撲互斥只回報一次；多站可與離線交付並存', () => {
  assert.deepEqual(resolveSelection({ selected: ['topology-single', 'topology-multisite'] }).conflicts, [{ id: 'topology-single', with: 'topology-multisite' }]);
  assert.deepEqual(resolveSelection({ selected: ['topology-multisite', 'offline-delivery'] }).conflicts, []);
});
test('資料庫種類是單選：沒選時採用預設的 MariaDB，選其他資料庫時不加 MariaDB，同時選兩種回報互斥', () => {
  const database = (selected: string[]) => resolveSelection({ selected }).capabilities.filter(id => catalog.find(item => item.id === id)?.group === 'database');
  assert.deepEqual(database([]), ['db-mariadb']);
  assert.deepEqual(database(['db-postgresql']), ['db-postgresql']);
  assert.deepEqual(database(['db-sqlserver']), ['db-sqlserver']);
  assert.deepEqual(resolveSelection({ selected: ['db-mariadb', 'db-sqlserver'] }).conflicts, [{ id: 'db-mariadb', with: 'db-sqlserver' }]);
  assert.ok(catalog.filter(item => item.group === 'database').every(item => item.choice === 'database' && item.appliesTo === 'backend'));
  // 藍圖沒有附資料庫模組時不提供資料庫種類，也就不會自動加入
  const scoped = scopeToBlueprint({ items: catalog, modules: ['db-postgresql'] });
  assert.deepEqual(scoped.filter(item => item.group === 'database').map(item => item.id), ['db-postgresql']);
  assert.deepEqual(resolveSelection({ selected: [], items: scoped }).capabilities.filter(id => id.startsWith('db-')), ['db-postgresql']);
  assert.deepEqual(resolveSelection({ selected: [], items: scopeToBlueprint({ items: catalog }) }).capabilities.filter(id => id.startsWith('db-')), []);
});
test('不在目錄或範本不提供的項目，以及依賴被關閉的項目都回報為未提供', () => {
  assert.deepEqual(resolveSelection({ selected: ['no-such'] }).unavailable, ['no-such']);
  assert.deepEqual(resolveSelection({ selected: ['notifications'], levels: { notifications: 'off' } }).unavailable, ['notifications']);
  assert.deepEqual(resolveSelection({ selected: ['permissions'], levels: { 'audit-log': 'off' } }).unavailable, ['permissions']);
});
test('範本覆寫影響預設勾選，但不能降級共同必要規範', () => {
  assert.deepEqual(defaultSelection().filter(id => catalog.find(item => item.id === id)?.group !== 'rules'), ['auth-login', 'permissions', 'db-mariadb', 'topology-single']);
  const levels = { 'auth-login': 'off', permissions: 'off', 'public-site': 'required', 'semantic-comments': 'off' } as const;
  assert.ok(effectiveCatalog(levels).some(item => item.id === 'semantic-comments' && item.level === 'required'));
  assert.ok(resolveSelection({ selected: [], levels }).capabilities.includes('public-site'));
  assert.match(levelProblems(levels).join(), /完整語意註解.*不能調整/);
  assert.deepEqual(levelProblems({ permissions: 'optional' }), []);
  assert.match(levelProblems({ unknown: 'off' }).join(), /找不到能力/);
  assert.match(levelProblems({ permissions: 'required', 'audit-log': 'off' }).join(), /稽核紀錄.*不提供/);
});
test('快照代號可還原為目錄項目，已移除的代號被略過', () => {
  assert.deepEqual(capabilitiesById(['permissions', 'removed', 'naming-zh']).map(item => item.id), ['naming-zh', 'permissions']);
});
test('取消登入時列出所有直接與間接依賴它的已啟用能力', () => {
  const active = resolveSelection({ selected: ['controlled-files', 'public-site'] }).capabilities;
  assert.deepEqual(dependentsOf({ items: catalog, active, id: 'auth-login' }), ['audit-log', 'permissions', 'controlled-files', 'public-site']);
  assert.deepEqual(dependentsOf({ items: catalog, active, id: 'public-site' }), []);
});
test('標準資料表的表名與欄位都是 snake_case，同表欄位不重複，唯一鍵指向存在的欄位', () => {
  const snake = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
  for (const item of catalog) for (const table of item.dataModel ?? []) {
    assert.match(table.name, snake, `${item.id} ${table.name}`);
    const names = table.columns.map(column => column.name);
    assert.equal(new Set(names).size, names.length, `${table.name} 欄位重複`);
    for (const name of names) assert.match(name, snake, `${table.name}.${name}`);
    for (const keys of table.unique ?? []) for (const key of keys) assert.ok(names.includes(key), `${table.name} 唯一鍵 ${key} 不在欄位中`);
  }
});
test('每張標準資料表都有 created_at 與 updated_at；業務表另有可為空的 created_by、updated_by；不用 is_deleted', () => {
  const businessTables = ['users', 'roles', 'user_grants', 'tenants', 'departments', 'files', 'file_attachments', 'notifications', 'news_posts'];
  for (const item of catalog) for (const table of item.dataModel ?? []) {
    if (table.extend) continue;
    const columns = new Map(table.columns.map(column => [column.name, column]));
    for (const name of ['created_at', 'updated_at']) assert.equal(columns.get(name)?.type, 'datetime', `${table.name}.${name}`);
    for (const name of ['created_by', 'updated_by']) {
      if (businessTables.includes(table.name)) assert.deepEqual([columns.get(name)?.type, columns.get(name)?.nullable], ['bigint', true], `${table.name}.${name}`);
      else assert.ok(!columns.has(name), `${table.name} 是系統表，不加 ${name}`);
    }
    assert.ok(!columns.has('is_deleted'), table.name);
  }
});
test('規範條文涵蓋統一標準：DATETIME(6)、軟刪除、ProblemDetails errorCode、ListQuery、頁面排法與 DataTable、AGENTS.md 唯一來源', () => {
  const text = (id: string) => catalog.find(item => item.id === id)!.rules.join('\n');
  assert.match(text('data-naming'), /DATETIME\(6\)/);
  assert.match(text('data-naming'), /deleted_at/);
  assert.match(text('data-naming'), /uuid/);
  assert.match(text('layering-contracts'), /errorCode/);
  assert.match(text('layering-contracts'), /ListQuery/);
  assert.match(text('layering-contracts'), /api\/<複數資源>/);
  assert.match(text('reusable-ui'), /_components/);
  assert.match(text('reusable-ui'), /DataTable/);
  assert.match(text('naming-zh'), /CLAUDE\.md 只放一行/);
  assert.match(text('naming-zh'), /apps\/media-server/);
  assert.match(text('naming-zh'), /1000 行/);
});
test('資料庫命名是共同必要規範；未啟用多組織時標準資料表不含 tenant_id', () => {
  assert.ok(defaultSelection().includes('data-naming'));
  const model = resolveDataModel({ items: catalog, selected: resolveSelection({ selected: ['permissions', 'department-tree'] }).capabilities });
  assert.deepEqual([...model.keys()], ['auth-login', 'audit-log', 'permissions', 'department-tree']);
  for (const tables of model.values()) for (const table of tables) {
    assert.ok(!table.columns.some(column => column.name === 'tenant_id'), table.name);
    assert.ok(!('tenant' in table), '展開後不保留 tenant 標記');
  }
  assert.deepEqual(model.get('permissions')!.find(table => table.name === 'roles')!.unique, [['name']]);
});
test('啟用多組織：租戶資料表加上不可為空的 tenant_id 並改成租戶內唯一；可為平台層的表改由多組織補欄位', () => {
  const selected = resolveSelection({ selected: ['permissions', 'multi-tenant', 'department-tree'] }).capabilities;
  const model = resolveDataModel({ items: catalog, selected });
  const roles = model.get('permissions')!.find(table => table.name === 'roles')!;
  assert.deepEqual(roles.columns.slice(0, 2).map(column => column.name), ['id', 'tenant_id']);
  assert.equal(roles.columns[1].nullable, undefined);
  assert.deepEqual(roles.unique, [['tenant_id', 'name']]);
  const rolePermissions = model.get('permissions')!.find(table => table.name === 'role_permissions')!;
  assert.equal(rolePermissions.columns[0].name, 'tenant_id', '沒有 id 的關聯表把 tenant_id 放最前面');
  const users = model.get('auth-login')!.find(table => table.name === 'users')!;
  assert.ok(!users.columns.some(column => column.name === 'tenant_id'), '藍圖已附的 users 不直接加 tenant_id');
  assert.deepEqual(users.unique, [['email']], '電子郵件維持全系統唯一');
  const extensions = model.get('multi-tenant')!.filter(table => table.extend);
  assert.deepEqual(extensions.map(table => table.name), ['users', 'audit_logs']);
  assert.deepEqual(extensions[0].columns, [{ name: 'tenant_id', type: 'bigint', nullable: true, comment: '所屬租戶；平台層資料為空' }]);
  assert.equal(model.get('multi-tenant')![0].name, 'tenants');
  // 解析是純函式，不改動目錄本身
  assert.ok(!catalog.find(item => item.id === 'permissions')!.dataModel!.find(table => table.name === 'roles')!.columns.some(column => column.name === 'tenant_id'));
});
test('受控附件與分段上傳：有標準資料表與可驗收的規則，分段上傳依賴受控附件', () => {
  const [files] = capabilitiesById(['controlled-files']);
  assert.deepEqual(files.dataModel?.map(table => table.name), ['files', 'file_attachments']);
  assert.deepEqual(files.dataModel?.find(table => table.name === 'files')?.unique, [['public_id']]);
  assert.ok(files.verification.some(item => /備份還原/.test(item)));
  const [chunked] = capabilitiesById(['chunked-upload']);
  assert.equal(chunked.status, 'rules_ready');
  assert.deepEqual(chunked.requires, ['controlled-files']);
  assert.match(chunked.rules.join('\n'), /X-Chunk-Sha256/);
  assert.deepEqual(resolveSelection({ selected: ['chunked-upload'] }).capabilities.filter(id => ['controlled-files', 'permissions', 'auth-login'].includes(id)).sort(), ['auth-login', 'controlled-files', 'permissions']);
});
test('站內通知、即時推送與公開網站：依賴、標準資料表與規則可驗收，多組織時通知可為平台層、最新消息屬於租戶', () => {
  const [notifications, realtime, site] = capabilitiesById(['notifications', 'realtime', 'public-site']);
  assert.deepEqual([notifications.requires, realtime.requires, site.requires], [['auth-login', 'permissions'], ['auth-login'], ['auth-login', 'permissions']]);
  assert.deepEqual([notifications.appliesTo, realtime.appliesTo, site.appliesTo], [undefined, undefined, undefined], '三者都需要前後端，只放完整藍圖');
  assert.deepEqual(notifications.dataModel?.find(table => table.name === 'notifications')?.unique, [['user_id', 'dedupe_key']]);
  assert.match(notifications.rules.join('\n'), /目前.*權限/);
  assert.match(realtime.rules.join('\n'), /access_token/);
  assert.match(realtime.rules.join('\n'), /WebSocket/);
  assert.match(site.rules.join('\n'), /\/api\/public\//);
  assert.ok(site.verification.some(item => /401/.test(item)));
  const tables = resolveDataModel({ items: catalog, selected: ['notifications', 'public-site', 'multi-tenant'] });
  const news = tables.get('public-site')?.find(table => table.name === 'news_posts');
  assert.deepEqual([news?.columns[1]?.name, news?.columns[1]?.nullable, news?.unique], ['tenant_id', undefined, [['tenant_id', 'public_id']]]);
  assert.ok(!tables.get('notifications')?.[0].columns.some(column => column.name === 'tenant_id'), '通知的租戶欄位由多組織以補欄位方式加入');
  assert.ok(tables.get('multi-tenant')?.some(table => table.name === 'notifications' && table.extend && table.columns[0].nullable));
});

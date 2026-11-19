/** @file 驗證藍圖從主機匯入到產生及檢查的關鍵路徑，測試只操作暫存資料。 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { auditBlueprint } from '../apps/api/src/blueprint-audit';
import { blueprintManifest, blueprintSchema } from '../apps/api/src/blueprint-validation';
import { writeBlueprint } from '../apps/runner/src/blueprint-writer';
import { LocalFiles } from '../scripts/local-files/store.mjs';

test('範例來源可匯入，驗收會列出具體的分層、命名與註解問題', async () => {
  const temp = await realpath(await mkdtemp(resolve(tmpdir(), 'blueprint-test-')));
  try {
    const host = new LocalFiles(resolve(temp, 'state'));
    const source = await realpath('blueprints/astro-nestjs');
    const [entry] = await host.blueprintRead({ root: source, paths: [blueprintManifest], excludes: [] });
    const manifest = blueprintSchema.parse(JSON.parse(entry.text));
    const files = await host.blueprintRead({ root: source, paths: manifest.files, excludes: [] });
    const id = randomUUID();
    await writeBlueprint({ workspace: temp, value: { sessionId: id, mode: 'project', files } });
    const root = resolve(temp, id, 'project');
    const result = await auditBlueprint({ root, manifest, required: manifest.files });
    assert.deepEqual(result.findings, []);
    assert.equal(result.skippedCount, 0);

    const controller = 'apps/api/src/modules/status/Wrong.controller.ts';
    await writeFile(resolve(root, controller), "import './status.repository';\nconst value: any = 1;\n");
    const panel = '<section><h2>{title}</h2><p>{body}</p></section>';
    const repeated = 'apps/web/src/components/Summary.tsx';
    await writeFile(resolve(root, repeated), `/** @file 測試用重複區塊。 */\n/** 摘要。 */\nexport default function Summary() {\n  return <div>${panel}${panel}${panel}</div>;\n}\n`);
    const next = await auditBlueprint({
      root,
      manifest: { ...manifest, exceptions: [{ rule: 'naming', path: controller, reason: '相容既有使用方式', approvedBy: '工程主管' }] },
      required: [...manifest.files, 'required.ts'],
    });
    assert.ok(next.findings.some(row => row.path === controller && row.rule === 'boundaries'));
    assert.ok(next.findings.some(row => row.path === controller && row.rule === 'style'));
    assert.ok(next.findings.some(row => row.path === controller && row.rule === 'comments'));
    assert.ok(next.findings.some(row => row.path === controller && row.rule === 'naming' && row.exception?.approvedBy === '工程主管'));
    assert.ok(next.findings.some(row => row.path === 'required.ts' && row.rule === 'structure'));
    assert.ok(next.findings.some(row => row.path === repeated && row.rule === 'duplication' && row.line === 4 && /出現 3 次/.test(row.message)));
    assert.equal(next.findings.filter(row => row.rule === 'duplication').length, 1);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('拒絕匯入秘密與連結，功能衝突會保留原檔並回收本次新增檔案', async () => {
  const temp = await realpath(await mkdtemp(resolve(tmpdir(), 'blueprint-test-')));
  try {
    const host = new LocalFiles(resolve(temp, 'state'));
    await writeFile(resolve(temp, '.env'), 'PRIVATE');
    await writeFile(resolve(temp, 'outside.txt'), 'KEEP');
    await symlink(resolve(temp, 'outside.txt'), resolve(temp, 'alias.txt'));
    await assert.rejects(host.blueprintRead({ root: temp, paths: ['.env'], excludes: [] }));
    await assert.rejects(host.blueprintRead({ root: temp, paths: ['alias.txt'], excludes: [] }));
    const sessionId = randomUUID();
    const project = resolve(temp, sessionId, 'project');
    await writeBlueprint({ workspace: temp, value: { sessionId, mode: 'project', files: [{ path: 'README.md', text: '原始內容' }] } });
    await assert.rejects(writeBlueprint({ workspace: temp, value: { sessionId, mode: 'feature', files: [
      { path: 'feature.ts', text: '新檔' }, { path: 'README.md', text: '覆蓋' },
    ] } }), /已有同名檔案/);
    await assert.rejects(readFile(resolve(project, 'feature.ts')));
    assert.equal(await readFile(resolve(project, 'README.md'), 'utf8'), '原始內容');
    await mkdir(resolve(project, 'assets'));
    await symlink(temp, resolve(project, 'assets', 'outside'), 'dir');
    await assert.rejects(writeBlueprint({ workspace: temp, value: { sessionId, mode: 'feature', files: [
      { path: 'assets/outside/outside.txt', text: '覆蓋' },
    ] } }), /不安全/);
    assert.equal(await readFile(resolve(temp, 'outside.txt'), 'utf8'), 'KEEP');
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('發布固定來源及能力，建案與版本比較沿用快照', async context => {
  const temp = await realpath(await mkdtemp(resolve(tmpdir(), 'blueprint-release-')));
  try {
    for (const [key, value] of Object.entries({
      DB_PASSWORD: 'test', ADMIN_PASSWORD: 'test-password', SESSION_SECRET: 's'.repeat(32),
      RUNNER_SECRET: 'r'.repeat(32), LOCAL_FILES_SECRET: 'l'.repeat(32), DATA_DIR: resolve(temp, 'api'), WORKSPACE_DIR: temp,
    })) process.env[key] = value;
    const { Template } = await import('../apps/api/src/db');
    const { publishBlueprint, readBlueprintDraft, renderBlueprintFeature } = await import('../apps/api/src/blueprints');
    const { compareProjectBlueprint, planProject, projectAudit } = await import('../apps/api/src/project-blueprints');
    const { cp } = await import('node:fs/promises');
    const templateId = randomUUID();
    const id = randomUUID();
    const root = resolve(temp, 'source');
    await cp('blueprints/astro-nestjs', root, { recursive: true });
    const template = Template.build({ id: templateId, name: '範例藍圖', root, excludes: [], capabilities: {}, version: 1 });
    context.mock.method(Template, 'findByPk', async () => template);
    const host = new LocalFiles(resolve(temp, 'state'));
    context.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
      const request = JSON.parse(String(options.body));
      return Response.json(await host.handle(request.method, request.input));
    });
    const draft = await readBlueprintDraft(templateId);
    await assert.rejects(publishBlueprint({ id: templateId, digest: '0'.repeat(64) }), /已變更/);
    await publishBlueprint({ id: templateId, digest: draft.digest });
    await assert.rejects(publishBlueprint({ id: templateId, digest: draft.digest }), /已發布/);

    /** 下一個藍圖版本，由範例目前版本推得，範例升版時不必改測試。 */
    const upgrade = draft.manifest.version.replace(/\d+$/, patch => String(Number(patch) + 1));
    const options = { templateId, version: draft.manifest.version, name: 'demo-portal', selected: ['public-site'] };
    const first = await planProject(options);
    const manifestFile = resolve(root, blueprintManifest);
    await writeFile(manifestFile, JSON.stringify({ ...draft.manifest, version: upgrade }));
    await writeFile(resolve(root, 'README.md'), '# 新版 {{projectName}}\n');
    template.set({ capabilities: { 'public-site': 'off' }, version: 2 });
    const next = await readBlueprintDraft(templateId);
    await publishBlueprint({ id: templateId, digest: next.digest });
    assert.deepEqual((await planProject(options)).rendered, first.rendered);
    await assert.rejects(planProject({ ...options, version: upgrade }), /未提供/);

    const { Session } = await import('../apps/api/src/db');
    const session = Session.build({ id, templateId, selection: {
      ...first.selection,
      blueprint: { name: options.name, version: options.version, digest: draft.digest, rules: first.rendered.lock.rules },
    } });
    await writeBlueprint({ workspace: temp, value: { sessionId: id, mode: 'project', files: first.rendered.files } });
    assert.deepEqual((await projectAudit(session)).findings, []);
    const feature = renderBlueprintFeature({ release: draft, generator: 'api-module', name: 'customer-records', projectName: options.name });
    await writeBlueprint({ workspace: temp, value: { sessionId: id, mode: 'feature', files: feature.files } });
    assert.deepEqual((await projectAudit(session)).findings, []);

    await writeFile(resolve(temp, id, 'project', '.prettierrc'), '{}\n');
    assert.ok((await projectAudit(session)).findings.some(entry => entry.path === '.prettierrc' && entry.rule === 'structure'));
    await writeFile(resolve(temp, id, 'project', 'README.md'), '# 業務文件\n');
    const comparison = await compareProjectBlueprint({ session, version: upgrade });
    assert.ok(comparison.changes.some(change => change.path === 'README.md' && change.locallyChanged));
    assert.ok(comparison.changes.some(change => change.path.endsWith('about.astro') && change.kind === 'removed'));
    assert.equal(await readFile(resolve(temp, id, 'project', 'README.md'), 'utf8'), '# 業務文件\n');
  } finally { await rm(temp, { recursive: true, force: true }); }
});

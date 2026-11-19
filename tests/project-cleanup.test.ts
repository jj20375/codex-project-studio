/** @file 驗證專案清理只刪除確認過的工作區內容，不跟隨符號連結。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectProject, cleanupProject, projectExists } from '../apps/runner/src/project-cleanup.js';

test('清理要求內容未變更，並保護其他工作區及連結目標', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cleanup-'));
  const sessionId = '12345678-1234-4234-8234-123456789abc';
  const project = join(workspace, sessionId, 'project');
  try {
    await mkdir(project, { recursive: true });
    const outside = join(workspace, 'outside');
    await writeFile(outside, '保留');
    await writeFile(join(project, '.env'), 'secret');
    await mkdir(join(project, 'node_modules'));
    await writeFile(join(project, 'node_modules', 'a'), 'abc');
    await symlink(outside, join(project, 'link'));
    assert.equal(await projectExists({ workspace, sessionId }), true);
    const before = await inspectProject({ workspace, sessionId });
    assert.equal(before.count, 4);
    assert.equal(before.bytes, 9);
    await writeFile(join(project, 'new'), 'change');
    await assert.rejects(cleanupProject({ workspace, sessionId, fingerprint: before.fingerprint }), /已變更/);
    const current = await inspectProject({ workspace, sessionId });
    await cleanupProject({ workspace, sessionId, fingerprint: current.fingerprint });
    assert.equal(await readFile(outside, 'utf8'), '保留');
    assert.equal(await projectExists({ workspace, sessionId }), false);
    await assert.rejects(inspectProject({ workspace, sessionId }), /沒有可清理/);
    await mkdir(project);
    assert.equal(await projectExists({ workspace, sessionId }), true);
    await assert.rejects(inspectProject({ workspace, sessionId: '../outside' }), /識別碼/);
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('拒絕將 project 符號連結作為清理目標', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'cleanup-link-'));
  const sessionId = '12345678-1234-4234-8234-123456789abc';
  try {
    await mkdir(join(workspace, sessionId));
    await mkdir(join(workspace, 'outside'));
    await symlink(join(workspace, 'outside'), join(workspace, sessionId, 'project'));
    await assert.rejects(inspectProject({ workspace, sessionId }), /路徑無效/);
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

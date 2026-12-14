/** @file 檢查匯出前收集檔案的排除規則與上限。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { collectProjectFiles } from '../apps/api/src/project-files';

test('略過相依套件、建置產物、秘密與 symlink，保留 .env.example、.env.<模式>-<應用>.local.example 與設定隱藏檔', async () => {
  const temp = await mkdtemp(resolve(tmpdir(), 'project-files-'));
  try {
    const root = resolve(temp, 'project');
    for (const dir of ['apps/api/src', 'node_modules/x', '.git', 'apps/web/dist', 'apps/web/.astro']) await mkdir(resolve(root, dir), { recursive: true });
    for (const file of ['AGENTS.md', '.gitignore', '.env', '.env.local', '.env.example', '.env.development-api.local', '.env.development-api.local.example', 'apps/api/src/main.ts', 'node_modules/x/i.js', '.git/HEAD', 'apps/web/dist/a.js', 'apps/web/.astro/t.d.ts']) await writeFile(resolve(root, file), 'x');
    await symlink(resolve(temp, 'outside'), resolve(root, 'link'));
    const files = await collectProjectFiles(root);
    assert.deepEqual(files.map(file => file.path).sort(), ['.env.development-api.local.example', '.env.example', '.gitignore', 'AGENTS.md', 'apps/api/src/main.ts']);
  } finally { await rm(temp, { recursive: true, force: true }); }
});
test('project/ 不存在時回傳空陣列', async () => {
  assert.deepEqual(await collectProjectFiles(resolve(tmpdir(), 'missing-' + Date.now())), []);
});

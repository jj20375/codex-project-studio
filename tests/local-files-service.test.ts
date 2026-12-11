/** @file 驗證本機檔案服務的程式指紋與開機自動啟動設定：程式改了要能偵測到，launchd 設定要能以新版自動重啟。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { serviceFingerprint, serviceSources } from '../scripts/local-files/fingerprint.mjs';
import { label, plist } from '../scripts/local-files-autostart.mjs';

test('程式指紋涵蓋入口與 local-files 模組，任一檔案修改都會改變，內容相同則不變', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'local-files-print-'));
  try {
    await mkdir(resolve(root, 'scripts/local-files'), { recursive: true });
    await writeFile(resolve(root, 'scripts/local-files.mjs'), 'entry');
    await writeFile(resolve(root, 'scripts/local-files/store.mjs'), 'store');
    await writeFile(resolve(root, 'scripts/local-files/notes.txt'), 'ignored');
    assert.deepEqual((await serviceSources(root)).map(path => path.slice(root.length)), ['/scripts/local-files.mjs', '/scripts/local-files/store.mjs']);
    const first = await serviceFingerprint(root);
    assert.equal(await serviceFingerprint(root), first);
    await writeFile(resolve(root, 'scripts/local-files/notes.txt'), 'changed');
    assert.equal(await serviceFingerprint(root), first, '非 .mjs 檔案不影響');
    await writeFile(resolve(root, 'scripts/local-files/store.mjs'), 'store v2');
    const second = await serviceFingerprint(root);
    assert.notEqual(second, first);
    await writeFile(resolve(root, 'scripts/local-files/fingerprint.mjs'), 'new module');
    assert.notEqual(await serviceFingerprint(root), second, '新增模組也算程式更新');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('launchd 設定登入即啟動、結束後重啟、標記由 launchd 管理，並跳脫路徑中的 XML 特殊字元', () => {
  const xml = plist({ node: '/opt/node/bin/node', studio: '/Users/me/R&D <studio>' });
  assert.match(xml, new RegExp(`<key>Label</key><string>${label.replace(/\./g, '\\.')}</string>`));
  assert.match(xml, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(xml, /<key>KeepAlive<\/key><true\/>/);
  assert.match(xml, /<key>LOCAL_FILES_SUPERVISED<\/key><string>1<\/string>/);
  assert.match(xml, /<string>\/Users\/me\/R&amp;D &lt;studio&gt;\/scripts\/local-files\.mjs<\/string>/);
  assert.doesNotMatch(xml, /R&D/);
  assert.match(xml, /\.runtime\/local-files\/service\.log/);
});

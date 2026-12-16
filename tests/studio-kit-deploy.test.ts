/** @file 驗證 studio check 的部署檢查：必要腳本與 .sh／.ps1 成對、各環境的 .env 範本、範本秘密判斷（含能力模組）、能力模組設定成對、真正的環境變數檔進版控，以及腳本的 shebang、換行與 BOM。只用記憶體檔案，不讀寫磁碟。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkDeploy, parseEnvLine } from '../packages/studio-kit/src/deploy';
import { checkProject } from '../packages/studio-kit/src/engine';

/** 測試用的部署規範：兩支腳本、兩個環境。 */
const adapter = { dir: 'deploy', scripts: ['deploy', 'dc'], environments: ['development', 'production'] };
/** 合格的 bash 腳本內容。 */
const sh = '#!/usr/bin/env bash\nset -euo pipefail\n';
/** 合格的 PowerShell 腳本內容（含 BOM）。 */
const ps1 = '﻿# 說明\nparam()\n';
/** 合格的環境範本。 */
const example = 'DB_PASSWORD=change-me\nAUTH_ACCESS_TOKEN_KEY=\nWEB_PORT=8090\n';

/**
 * 建立一組合格的部署檔，再套用覆寫（值為 undefined 代表移除）。
 * @param overrides 要覆寫或移除的檔案。
 * @returns 路徑對應內容。
 */
function deployFiles(overrides: Record<string, string | undefined> = {}): Record<string, string> {
  const files: Record<string, string | undefined> = {
    'deploy/deploy.sh': sh, 'deploy/deploy.ps1': ps1, 'deploy/dc.sh': sh, 'deploy/dc.ps1': ps1,
    'deploy/.env.development.example': example, 'deploy/.env.production.example': example, ...overrides,
  };
  return Object.fromEntries(Object.entries(files).filter((entry): entry is [string, string] => entry[1] !== undefined));
}

/**
 * 執行部署檢查並只取訊息與路徑。
 * @param files 路徑對應內容。
 * @returns 每筆問題的「路徑：訊息」。
 */
function run(files: Record<string, string>) {
  return checkDeploy({ adapter, files: Object.keys(files).sort(), text: path => files[path] }).map(finding => {
    assert.equal(finding.rule, 'deploy');
    return `${finding.path}${finding.line ? `:${finding.line}` : ''}`;
  });
}

test('部署檢查：合格的部署資料夾沒有問題', () => {
  assert.deepEqual(run(deployFiles()), []);
});

test('部署檢查：缺少必要腳本、只有單邊版本、缺少環境範本都會回報', () => {
  assert.deepEqual(run(deployFiles({ 'deploy/dc.sh': undefined, 'deploy/dc.ps1': undefined })).length, 2);
  assert.deepEqual(run(deployFiles({ 'deploy/deploy.ps1': undefined })), ['deploy/deploy.ps1']);
  // 規範以外的腳本也要成對
  assert.deepEqual(run(deployFiles({ 'deploy/extra.sh': sh })), ['deploy/extra.sh']);
  assert.deepEqual(run(deployFiles({ 'deploy/.env.production.example': undefined })), ['deploy/.env.production.example']);
});

test('部署檢查：真正的環境變數檔出現在檔案清單（沒有被 .gitignore 排除）時回報', () => {
  assert.deepEqual(run(deployFiles({ 'deploy/.env.production': 'DB_PASSWORD=real\n' })), ['deploy/.env.production']);
  assert.deepEqual(run(deployFiles({ 'deploy/.env': 'X=1\n' })), ['deploy/.env']);
});

test('部署檢查：範本裡的密碼、金鑰與連線字串密碼只能留空、change-me 或變數參照', () => {
  const secrets = [
    'DB_PASSWORD=Sup3rSecret',
    'API_KEY="abc123"',
    'ConnectionStrings__Default=Server=db;Database=app;Password=hunter2',
    'GITHUB_TOKEN=ghp_xxx',
  ].join('\n');
  assert.deepEqual(run(deployFiles({ 'deploy/.env.development.example': secrets })), [1, 2, 3, 4].map(line => `deploy/.env.development.example:${line}`));
  const allowed = [
    '# DB_PASSWORD=註解不算',
    'DB_PASSWORD=',
    'DB_ROOT_PASSWORD=change-me',
    'AUTH_ACCESS_TOKEN_KEY=change-me-to-a-random-string',
    'ConnectionStrings__Default=Server=db;Database=app;User=app;Password=${DB_PASSWORD}',
    'SESSION_SECRET=${SESSION_SECRET}',
    'WEB_PORT=8090',
    'MONKEY_NAME=not-a-secret-because-KEY-is-not-a-segment',
    'Auth__AccessTokenKey=',
  ].join('\n');
  assert.deepEqual(run(deployFiles({ 'deploy/.env.development.example': allowed })), []);
});

test('部署檢查：.sh 需以 bash shebang 開頭且不可有 CRLF，.ps1 需有 UTF-8 BOM', () => {
  assert.deepEqual(run(deployFiles({ 'deploy/deploy.sh': 'echo hi\n' })), ['deploy/deploy.sh:1']);
  assert.deepEqual(run(deployFiles({ 'deploy/dc.sh': '#!/usr/bin/env bash\r\necho hi\r\n' })), ['deploy/dc.sh']);
  assert.deepEqual(run(deployFiles({ 'deploy/dc.ps1': '# 沒有 BOM\n' })), ['deploy/dc.ps1:1']);
});

test('解析 .env 行：去掉 export 與成對引號、行尾註解，註解與空白行略過', () => {
  assert.deepEqual(parseEnvLine('export A_B="x y"'), { key: 'A_B', value: 'x y' });
  assert.deepEqual(parseEnvLine("HEALTH_EXPECT='\"database\":\"ok\"'"), { key: 'HEALTH_EXPECT', value: '"database":"ok"' });
  assert.deepEqual(parseEnvLine('WEB_PORT=8090 # 對外 port'), { key: 'WEB_PORT', value: '8090' });
  assert.equal(parseEnvLine('# 註解'), undefined);
  assert.equal(parseEnvLine(''), undefined);
});

test('部署檢查接上引擎：規範設定 deploy 時才檢查，問題歸在「deploy」規則', () => {
  const files = deployFiles({ 'deploy/dc.ps1': undefined });
  const run = (adapters: Record<string, unknown>) => checkProject({
    conventionsText: JSON.stringify({ schemaVersion: 1, name: 'x', version: '1.0.0', adapters }),
    lockText: null, files: Object.keys(files), read: path => ({ text: files[path] }), changed: null,
  }).findings.filter(finding => finding.rule === 'deploy').map(finding => finding.path);
  assert.deepEqual(run({ deploy: adapter }), ['deploy/dc.ps1']);
  assert.deepEqual(run({}), []);
});

test('部署檢查：--changed 模式仍以全部檔案判斷缺少與成對，內容只檢查變動的檔案', () => {
  const files = deployFiles({ 'deploy/dc.ps1': '# 沒有 BOM\n' });
  const paths = Object.keys(files).sort();
  const changedOnly = (checked: string[]) => checkDeploy({ adapter, files: paths, checked, text: path => files[path] }).map(finding => finding.path);
  assert.deepEqual(changedOnly(['apps/web/src/index.ts']), []);
  assert.deepEqual(changedOnly(['deploy/dc.ps1']), ['deploy/dc.ps1']);
  const missing = deployFiles({ 'deploy/dc.sh': undefined });
  assert.deepEqual(checkDeploy({ adapter, files: Object.keys(missing), checked: [], text: path => missing[path] }).map(finding => finding.path), ['deploy/dc.sh']);
});

test('部署檢查：有服務的能力模組須有 .conf，只有設定的模組（資料庫種類）可只有 .conf；modules/*.env.example 同樣不可含真實秘密', () => {
  const module = { 'deploy/modules/media.conf': 'APP_IMAGES="apps/media-server/Dockerfile=x-media"\n', 'deploy/modules/media.compose.yaml': 'services: {}\n', 'deploy/modules/media.env.example': 'MEDIA_TOKEN_SECRET=change-me\nMEDIA_STORAGE=filesystem\n' };
  assert.deepEqual(run(deployFiles(module)), []);
  assert.deepEqual(run(deployFiles({ ...module, 'deploy/modules/media.compose.yaml': undefined })), []);
  assert.deepEqual(run(deployFiles({ ...module, 'deploy/modules/db-postgresql.conf': 'DB_ENGINE=postgresql\n' })), []);
  assert.deepEqual(run(deployFiles({ ...module, 'deploy/modules/media.conf': undefined })), ['deploy/modules/media.compose.yaml']);
  assert.deepEqual(run(deployFiles({ ...module, 'deploy/modules/media.env.example': 'MEDIA_TOKEN_SECRET=c2b7f0a9e1d4\n' })), ['deploy/modules/media.env.example:1']);
});

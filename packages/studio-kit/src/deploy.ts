/** @file 部署資料夾檢查：必要腳本存在且 .sh 與 .ps1 成對、各環境有 .env 範本、範本（含能力模組 modules/*.env.example）不含真實秘密、能力模組的 .conf 與 .compose.yaml 成對、真正的環境變數檔沒有進版控，以及腳本的換行與編碼能在目標機執行；純函式，只比對呼叫端提供的檔案清單與文字。 */
import { posix } from 'node:path';
import type { Finding, TextOf } from './types';
import type { DeployAdapter } from './validation';

/** 代表秘密的名稱片段：密碼、金鑰、token、secret。 */
const secretWords = new Set(['PASSWORD', 'PASSWD', 'PWD', 'SECRET', 'TOKEN', 'KEY', 'APIKEY']);

/**
 * 設定名稱是否看起來是秘密：以底線與駝峰切成片段後比對完整片段（MONKEY_NAME 不算），連線字串（常內含密碼）一律算。
 * @param key 設定名稱。
 * @returns 是秘密時為 true。
 */
function isSecretKey(key: string): boolean {
  if (/CONNECTIONSTRING/i.test(key)) return true;
  return key.split(/_+|(?<=[a-z0-9])(?=[A-Z])/).some(part => secretWords.has(part.toUpperCase()));
}
/** 範本允許的秘密值：留空，或以 change-me 開頭的明顯範例值（部署腳本會擋下仍是範例值的非開發環境）。 */
const placeholderValue = /^(?:|change-me[\w.-]*)$/i;
/** UTF-8 BOM；Windows PowerShell 5.1 讀取沒有 BOM 的 UTF-8 腳本時會當成系統編碼，中文訊息變亂碼甚至語法錯誤。 */
const bom = '\uFEFF';

/**
 * 解析 .env 範本的一行，取出設定名稱與值（去掉成對引號）；註解與空白行回傳 undefined。
 * @param line 一行文字。
 * @returns 名稱與值。
 */
export function parseEnvLine(line: string): { key: string; value: string } | undefined {
  const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
  if (!match) return undefined;
  const raw = match[2].trim();
  const value = /^(["']).*\1$/.test(raw) ? raw.slice(1, -1) : raw.replace(/\s+#.*$/, '');
  return { key: match[1], value };
}

/**
 * 檢查 .env 範本是否寫入了看起來像真實秘密的值。
 * @param input 範本路徑與內容。
 * @returns 每個疑似秘密一筆問題。
 */
function exampleSecrets({ path, source }: { path: string; source: string }): Finding[] {
  const findings: Finding[] = [];
  source.split(/\r?\n/).forEach((line, index) => {
    const entry = parseEnvLine(line);
    if (!entry || !isSecretKey(entry.key)) return;
    // 連線字串只檢查其中的 Password= 片段，其餘主機、資料庫名稱可以寫範例
    const value = /CONNECTIONSTRING/i.test(entry.key) ? (/(?:^|;)\s*(?:Password|Pwd)\s*=\s*([^;]*)/i.exec(entry.value)?.[1] ?? '') : entry.value;
    if (placeholderValue.test(value.trim()) || /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(value.trim())) return;
    findings.push({
      rule: 'deploy',
      path,
      line: index + 1,
      message: `${entry.key} 在範本裡有實際的值；範本會進版控，秘密請留空或寫 change-me 開頭的範例值，真正的值只放在不進版控的 deploy/.env.<環境>`,
    });
  });
  return findings;
}

/**
 * 依規範檢查部署資料夾。
 * @param input 設定、專案內全部檔案（已排除 .gitignore；判斷檔案是否存在與成對）、這次要檢查內容的檔案（--changed 模式只有變動的檔案，省略時等於全部）與讀檔函式。
 * @returns 問題清單。
 */
export function checkDeploy({ adapter, files, checked = files, text }: { adapter: DeployAdapter; files: readonly string[]; checked?: readonly string[]; text: TextOf }): Finding[] {
  const dir = adapter.dir.replace(/\/+$/, '');
  const inDir = files.filter(path => posix.dirname(path) === dir);
  const present = new Set(inDir);
  const findings: Finding[] = [];

  for (const script of adapter.scripts) {
    for (const extension of ['sh', 'ps1']) {
      const path = `${dir}/${script}.${extension}`;
      if (!present.has(path)) findings.push({ rule: 'deploy', path, message: `缺少部署腳本 ${script}.${extension}；部署腳本須同時提供 .sh（macOS／Linux）與 .ps1（Windows）` });
    }
  }
  for (const path of inDir) {
    const match = /^(.+)\.(sh|ps1)$/.exec(posix.basename(path));
    if (!match) continue;
    const partner = `${dir}/${match[1]}.${match[2] === 'sh' ? 'ps1' : 'sh'}`;
    if (!present.has(partner) && !adapter.scripts.includes(match[1])) {
      findings.push({ rule: 'deploy', path, message: `${posix.basename(path)} 沒有對應的 ${posix.basename(partner)}；部署腳本須 .sh 與 .ps1 成對，兩種主機才能用同一套流程` });
    }
  }
  for (const environment of adapter.environments) {
    const path = `${dir}/.env.${environment}.example`;
    if (!present.has(path)) findings.push({ rule: 'deploy', path, message: `缺少 ${environment} 環境的設定範本 .env.${environment}.example；部署腳本第一次執行時會從它複製出 deploy/.env.${environment}` });
  }

  // 能力模組（modules/<名稱>.conf、.compose.yaml、.env.example）：部署腳本依 .conf 加入映像與備份 volume、依 .compose.yaml 加入服務。
  // 有服務就一定要有 .conf，否則映像不會被建置或匯出；只有設定、沒有服務的模組（例如資料庫種類 db-*.conf）可以只有 .conf。
  const moduleDir = `${dir}/modules`;
  const moduleFiles = files.filter(path => posix.dirname(path) === moduleDir);
  const modulePresent = new Set(moduleFiles);
  for (const path of moduleFiles) {
    const match = /^(.+)\.compose\.yaml$/.exec(posix.basename(path));
    if (!match) continue;
    const partner = `${moduleDir}/${match[1]}.conf`;
    if (!modulePresent.has(partner)) findings.push({ rule: 'deploy', path, message: `${posix.basename(path)} 沒有對應的 ${posix.basename(partner)}；有服務的能力模組須同時提供 .conf（映像與備份 volume），映像才會被建置、匯出與備份` });
  }

  const contentChecked = new Set(checked);
  for (const path of moduleFiles.filter(item => contentChecked.has(item) && item.endsWith('.env.example'))) {
    const source = text(path);
    if (source !== undefined) findings.push(...exampleSecrets({ path, source }));
  }
  for (const path of inDir.filter(item => contentChecked.has(item))) {
    const name = posix.basename(path);
    if (/^\.env(?:\.|$)/.test(name) && !name.endsWith('.example')) {
      findings.push({ rule: 'deploy', path, message: `${name} 含有真正的部署設定與秘密，不可進版控；請在 .gitignore 排除（例如 .env*，再以 !.env*.example 保留範本）` });
      continue;
    }
    const source = text(path);
    if (source === undefined) continue;
    if (/^\.env\..+\.example$/.test(name)) findings.push(...exampleSecrets({ path, source }));
    else if (name.endsWith('.sh')) {
      if (!/^#!(?:\/usr\/bin\/env bash|\/bin\/bash)\s*$/m.test(source.split('\n', 1)[0])) {
        findings.push({ rule: 'deploy', path, line: 1, message: '部署腳本第一行須為 #!/usr/bin/env bash，直接執行時才會用 bash（腳本使用 bash 語法）' });
      }
      if (source.includes('\r\n')) findings.push({ rule: 'deploy', path, message: '.sh 須使用 LF 換行；CRLF 會讓 Linux 主機執行時出現 $\'\\r\': command not found（可在 .gitattributes 設定 *.sh text eol=lf）' });
    } else if (name.endsWith('.ps1') && !source.startsWith(bom)) {
      findings.push({ rule: 'deploy', path, line: 1, message: '.ps1 須以 UTF-8 BOM 儲存；Windows PowerShell 5.1 讀取沒有 BOM 的 UTF-8 會把中文當成系統編碼，出現亂碼或語法錯誤' });
    }
  }
  return findings;
}

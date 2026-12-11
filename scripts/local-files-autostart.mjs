/** @file 設定或移除 macOS 開機自動啟動本機檔案服務（launchd 使用者代理）；預設只列出將寫入的內容，加上 --yes 才實際寫入，--remove 移除。只寫入使用者自己的 ~/Library/LaunchAgents，不需要管理者權限。 */
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, rm, mkdir, access } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '..');
/** launchd 代理名稱，也是設定檔檔名。 */
export const label = 'com.codex-project-studio.local-files';
const agent = resolve(homedir(), 'Library/LaunchAgents', `${label}.plist`);
const directory = resolve(root, '.runtime/local-files');

/** XML 特殊字元跳脫，路徑含 & 或 < 時設定檔仍然有效。 @param value 原始字串。 @returns 跳脫後字串。 */
function xml(value) { return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

/** 產生 launchd 設定：登入即啟動、結束後自動重啟（服務發現程式更新時會自行退出換新版）、輸出寫到既有的服務紀錄檔。 @param input Node 執行檔與工作室根目錄。 @returns plist XML。 */
export function plist({ node, studio }) {
  const log = resolve(studio, '.runtime/local-files/service.log');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(resolve(studio, 'scripts/local-files.mjs'))}</string></array>
  <key>WorkingDirectory</key><string>${xml(studio)}</string>
  <key>EnvironmentVariables</key><dict><key>LOCAL_FILES_SUPERVISED</key><string>1</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
}

/** 停止由啟動腳本手動執行的舊服務，讓 launchd 的程序能使用同一個 port；只停止命令列確認為本服務的程序。 */
async function stopManual() {
  const pid = Number(await readFile(resolve(directory, 'service.pid'), 'utf8').catch(() => ''));
  if (!Number.isInteger(pid) || pid <= 0) return;
  try { process.kill(pid, 0); } catch { return; }
  if (!execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).includes('scripts/local-files.mjs')) return;
  process.kill(pid, 'SIGTERM');
  for (let waited = 0; waited < 5000; waited += 200) { try { process.kill(pid, 0); await sleep(200); } catch { return; } }
  throw Error(`無法停止目前的本機檔案服務（PID ${pid}），請手動結束後再執行`);
}

/** launchctl 的使用者網域。 */
const domain = `gui/${userInfo().uid}`;

async function main() {
  if (process.platform !== 'darwin') throw Error('開機自動啟動目前只支援 macOS；其他系統請在開機後執行 node scripts/start-local-files.mjs');
  const remove = process.argv.includes('--remove');
  const yes = process.argv.includes('--yes');
  const installed = await access(agent).then(() => true, () => false);
  if (remove) {
    if (!installed) { console.log('尚未設定開機自動啟動，不需要移除'); return; }
    if (!yes) { console.log(`將會：\n- 停止 launchd 代理 ${label}（本機檔案服務會一起停止）\n- 刪除 ${agent}\n確認後請加上 --yes 再執行一次。`); return; }
    try { execFileSync('launchctl', ['bootout', `${domain}/${label}`], { stdio: 'ignore' }); } catch { /* 代理未載入時直接刪除設定檔 */ }
    await rm(agent, { force: true });
    console.log('已移除開機自動啟動；需要時請執行 node scripts/start-local-files.mjs');
    return;
  }
  const content = plist({ node: process.execPath, studio: root });
  if (!yes) {
    console.log(`將會：\n- ${installed ? '覆寫' : '建立'} ${agent}\n- 停止目前手動啟動的本機檔案服務（如有），改由 launchd 管理\n- 載入代理：登入即啟動、結束後自動重啟、程式更新後於閒置時自動換新版\n- 使用 Node：${process.execPath}\n\n設定檔內容：\n${content}\n確認後請加上 --yes 再執行一次；之後可用 --remove 移除。`);
    return;
  }
  await mkdir(resolve(homedir(), 'Library/LaunchAgents'), { recursive: true });
  try { execFileSync('launchctl', ['bootout', `${domain}/${label}`], { stdio: 'ignore' }); } catch { /* 第一次設定時尚未載入 */ }
  await stopManual();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(agent, content, { mode: 0o644 });
  execFileSync('launchctl', ['bootstrap', domain, agent]);
  console.log(`已設定開機自動啟動：${agent}\n服務紀錄：${resolve(directory, 'service.log')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main().catch(error => { console.error(error.message); process.exitCode = 1; });

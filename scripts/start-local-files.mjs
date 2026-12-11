/** @file 在主機背景啟動本機檔案服務；重新啟動電腦後可再次執行，不重複啟動存活程序。加上 --restart 會先停止舊服務再以目前的程式啟動，只會停止確認為本服務的程序。 */
import { spawn, execFileSync } from 'node:child_process';
import { readFile,writeFile,mkdir,open,access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
const root=resolve(import.meta.dirname,'..');const directory=resolve(root,'.runtime/local-files');await mkdir(directory,{recursive:true,mode:0o700});
const pidFile=resolve(directory,'service.pid');
const restart=process.argv.includes('--restart');
/** 開機自動啟動的 launchd 設定；存在時由 launchd 負責重啟，這個腳本不另外啟動，避免兩個程序搶同一個 port。 */
const agent=resolve(homedir(),'Library/LaunchAgents/com.codex-project-studio.local-files.plist');
const supervised=process.platform==='darwin'&&await access(agent).then(()=>true,()=>false);
/** 讀取 PID 檔，且程序仍存活、命令列確實是本服務才回傳，避免 PID 被其他程式重用時誤停。 @returns PID 或 null。 */
async function runningPid(){
  const pid=Number(await readFile(pidFile,'utf8').catch(()=>''));
  if(!Number.isInteger(pid)||pid<=0)return null;
  try{process.kill(pid,0);}catch{return null;}
  if(process.platform==='win32')return pid;
  try{return execFileSync('ps',['-o','command=','-p',String(pid)],{encoding:'utf8'}).includes('scripts/local-files.mjs')?pid:null;}catch{return null;}
}
/** 等待條件成立，最多 timeout 毫秒。 @param input 條件與逾時。 @returns 是否成立。 */
async function waitFor({check,timeout}){for(let waited=0;waited<timeout;waited+=200){if(await check())return true;await sleep(200);}return false;}
const current=await runningPid();
if(current&&!restart){console.log(`本機檔案服務已在執行（PID ${current}）；程式更新後請加上 --restart 重新啟動`);process.exit(0);}
if(current){
  process.kill(current,'SIGTERM');
  if(!await waitFor({check:async()=>{try{process.kill(current,0);return false;}catch{return true;}},timeout:5000}))throw Error(`無法停止舊的本機檔案服務（PID ${current}），請手動結束後再執行`);
  console.log(`已停止舊的本機檔案服務（PID ${current}）`);
}
if(supervised){
  /** launchd 的 KeepAlive 會自動拉起新程序；等它寫入新的 PID。 */
  if(await waitFor({check:async()=>{const pid=await runningPid();return !!pid&&pid!==current;},timeout:15000})){console.log(`已由開機自動啟動以目前的程式重新啟動（PID ${await runningPid()}）`);process.exit(0);}
  throw Error('已設定開機自動啟動，但服務沒有在 15 秒內重新啟動；請查看 .runtime/local-files/service.log');
}
const log=await open(resolve(directory,'service.log'),'a',0o600);
const child=spawn(process.execPath,[resolve(root,'scripts/local-files.mjs')],{cwd:root,detached:true,windowsHide:true,stdio:['ignore',log.fd,log.fd]});
await writeFile(pidFile,String(child.pid),{mode:0o600});child.unref();await log.close();console.log(`已啟動本機檔案服務（PID ${child.pid}）`);

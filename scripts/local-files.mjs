/** @file 執行於主機的檔案橋接服務；容器只透過金鑰及 session 授權讀寫，不提供 shell 或任意 RPC。 */
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { LocalFiles } from './local-files/store.mjs';
import { serviceFingerprint } from './local-files/fingerprint.mjs';
const root=resolve(import.meta.dirname,'..');
const text=await readFile(process.env.LOCAL_FILES_ENV??resolve(root,'.env'),'utf8');
const settings=Object.fromEntries(text.split(/\r?\n/).filter(row=>row&&!row.startsWith('#')).map(row=>{const index=row.indexOf('=');return [row.slice(0,index),row.slice(index+1)];}));
const secret=settings.LOCAL_FILES_SECRET;if(!secret||secret.length<32)throw Error('請先執行 scripts/configure.mjs 建立本機檔案服務金鑰');
const stateDir=process.env.LOCAL_FILES_STATE_DIR??resolve(root,'.runtime/local-files');
const store=new LocalFiles(stateDir);await store.init();
let queue=Promise.resolve();
/** 啟動時的程式指紋；磁碟上的程式改了之後，執行中的仍是舊版，要重啟才生效。 */
const startedWith=await serviceFingerprint(root);
/** 最近一次比對結果；每次回應前更新，讓 API 能在錯誤訊息提示重啟。 */
let stale=false;
/** 處理中的請求數；由 launchd 管理時，只在閒置時退出換新版，不中斷進行中的匯出或套用。 */
let pending=0;
/** 由開機自動啟動（launchd KeepAlive）執行時為 1：發現程式更新就在閒置時自行退出，由 launchd 以新版重啟。 */
const supervised=process.env.LOCAL_FILES_SUPERVISED==='1';
/** 比對目前磁碟上的程式與啟動時是否相同。 */
async function checkStale(){stale=(await serviceFingerprint(root))!==startedWith;return stale;}
/** 開啟主機原生的資料夾選擇視窗。 @returns 使用者選取的絕對路徑。 */
async function pickFolder(){
  const options={timeout:120000,maxBuffer:65536};let selected;
  if(process.platform==='darwin')selected=await promisify(execFile)('osascript',['-e','POSIX path of (choose folder with prompt "選擇資料夾")'],options);
  else if(process.platform==='win32')selected=await promisify(execFile)('powershell.exe',['-NoProfile','-STA','-Command','Add-Type -AssemblyName System.Windows.Forms; $dialog = New-Object System.Windows.Forms.FolderBrowserDialog; if ($dialog.ShowDialog() -eq "OK") { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Write-Output $dialog.SelectedPath }'],options);
  else selected=await promisify(execFile)('zenity',['--file-selection','--directory','--title=選擇資料夾'],options);
  const path=selected.stdout.trim();if(!path)throw Error('未選取資料夾');return path;
}
/** 範本設定與匯出位置選擇不屬於任何聊天。 */
const sessionlessMethods=new Set(['inspect','pickPath','blueprintRead','exportCheck']);
createServer((request,response)=>{
  const supplied=request.headers['x-local-files-secret'];
  if(request.headers.origin||typeof supplied!=='string'||Buffer.byteLength(supplied)!==Buffer.byteLength(secret)||!timingSafeEqual(Buffer.from(supplied),Buffer.from(secret))){response.writeHead(401).end();return;}
  pending+=1;
  queue=queue.then(async()=>{
    try{
      if(await checkStale())response.setHeader('x-local-files-stale','1');
      if(request.method!=='POST'||request.url!=='/rpc')throw Error('無效請求');
      const chunks=[];let size=0;for await(const chunk of request){size+=chunk.length;if(size>2*1024*1024)throw Error('請求過大');chunks.push(chunk);}
      const {method,input}=JSON.parse(Buffer.concat(chunks).toString());
      if(!input||!sessionlessMethods.has(method)&&!/^[0-9a-f-]{36}$/.test(input.sessionId??''))throw Error('無效聊天');
      let result;
      if(method==='pick')result=await store.connect({...input,path:await pickFolder()});
      else if(method==='pickPath')result={path:await pickFolder()};
      else result=await store.handle(method,input);
      response.setHeader('Content-Type','application/json');response.end(JSON.stringify(result));
    }catch(error){response.writeHead(400,{'Content-Type':'application/json'});response.end(JSON.stringify({message:error.message}));}
  }).catch(()=>{response.writeHead(500).end();}).finally(()=>{pending-=1;});
}).listen(Number(settings.LOCAL_FILES_PORT??3052),settings.LOCAL_FILES_HOST??(process.platform==='linux'?'0.0.0.0':'127.0.0.1'),async()=>{
  /** 不論由啟動腳本或 launchd 執行都寫入 PID，啟動腳本才能判斷服務是否已在執行與重啟它。 */
  await writeFile(resolve(stateDir,'service.pid'),String(process.pid),{mode:0o600});
  console.log(`本機檔案服務已啟動（PID ${process.pid}${supervised?'，由開機自動啟動管理':''}）`);
});
/** 由 launchd 管理時每 10 秒比對一次；程式已更新且沒有處理中的請求就退出，launchd 會以新版重啟。 */
if(supervised)setInterval(async()=>{if(pending===0&&await checkStale()){console.log('偵測到程式更新，退出後由開機自動啟動以新版重啟');process.exit(0);}},10000).unref();

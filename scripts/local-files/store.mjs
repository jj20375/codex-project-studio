/** @file 本機資料夾授權與待確認變更；僅在選定根目錄內讀寫，不跟隨符號連結。 */
import { mkdir, readFile, writeFile, rename, readdir, lstat, realpath, open, link, unlink, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve, relative, isAbsolute, dirname, basename, sep } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

/** 參考專案常見的設定隱藏檔（含 studio 規範與 .gitattributes，藍圖需要讀取）；列出資料夾時仍可看見，其餘隱藏檔維持隱藏。 */
export const visibleDotfiles=new Set(['.gitignore','.dockerignore','.npmrc','.nvmrc','.editorconfig','.env.example','.prettierrc','.prettierignore','.github','.vscode','.studio','.gitattributes']);
/** 範本連接一律不參考的建置產物、相依套件與秘密。 */
export const defaultExcludes=['node_modules/**','**/node_modules/**','.git/**','**/dist/**','**/.astro/**','.runtime/**','**/.env','**/.env.local'];
/** 判斷名稱在列表時是否可見。 @param name 檔名。 @returns 是否顯示。 */
function visible(name){return !name.startsWith('.')||visibleDotfiles.has(name)||/^\.env(?:\.[a-z0-9-]+)*\.example$/i.test(name);}
/** 將簡化 glob 轉為正規式；`**` 可跨層，`*` 與 `?` 不跨越 `/`。 @param pattern 相對路徑樣式。 @returns 完整比對的正規式。 */
export function globToRegExp(pattern){
  const body=pattern.replace(/[.+^${}()|[\]\\]/g,'\\$&').replace(/\*\*\//g,'\u0000').replace(/\*\*/g,'\u0001').replace(/\*/g,'[^/]*').replace(/\?/g,'[^/]').replace(/\u0000/g,'(?:.*/)?').replace(/\u0001/g,'.*');
  return new RegExp('^'+body+'$');
}
/** 相對路徑或其目錄形式符合任一樣式即排除。 @param rel 以 / 分隔的相對路徑。 @param patterns 排除樣式。 @returns 是否排除。 */
export function isExcluded(rel,patterns){return patterns.some(pattern=>{const expression=globToRegExp(pattern);return expression.test(rel)||expression.test(rel+'/');});}
/** 只有範本連接（有 excludes 欄位）才套用預設排除，一般參考資料夾維持既有行為。 @param connection 連接。 @returns 生效的排除樣式。 */
function effectiveExcludes(connection){return Array.isArray(connection.excludes)?[...defaultExcludes,...connection.excludes]:[];}
/** 拒絕絕對路徑與上層逃逸的排除樣式。 @param excludes 使用者輸入。 @returns 無。 */
function validateExcludes(excludes){
  if(excludes===undefined)return;
  if(!Array.isArray(excludes)||excludes.length>100||!excludes.every(pattern=>typeof pattern==='string'&&pattern.length>0&&pattern.length<=200&&!pattern.startsWith('/')&&!pattern.includes('\\')&&!pattern.split('/').includes('..')))throw Error('排除樣式必須是範本內的相對路徑，最多 100 個');
}
/** 以 / 分隔的相對路徑，跨平台比對排除樣式。 @param root 根目錄。 @param target 目標。 @returns 相對路徑。 */
function relativePath(root,target){return relative(root,target).split(sep).join('/');}

/** 資料由本機服務持有，Docker 僅持有隨機 connection ID。 */
export class LocalFiles {
  constructor(directory) { this.directory = directory; this.state = { connections: [], plans: [], exports: [] }; }
  async init() { await mkdir(this.directory,{recursive:true,mode:0o700}); try { this.state=JSON.parse(await readFile(resolve(this.directory,'state.json'),'utf8')); this.deduplicateConnections(); this.state.exports??=[];for(const row of this.state.exports)if(row.state==='writing'){row.state='failed';row.error='服務重新啟動時匯出尚未完成';} for(const plan of this.state.plans)if(plan.state==='applying'){plan.state='needs_review';plan.error='服務在套用途中停止，請依已完成紀錄檢查原檔，不會自動重播';} await this.save(); } catch(error) { if(error.code!=='ENOENT') throw error; } }
  /** 同一聊天依真實路徑或檔案系統識別去重，保留清單歷史且不擴大寫入權限。 */
  deduplicateConnections() {
    const unique=[];
    for(const connection of this.state.connections){
      const existing=unique.find(row=>row.sessionId===connection.sessionId&&(row.root===connection.root||connection.inode>0&&row.device===connection.device&&row.inode===connection.inode));
      if(!existing){unique.push(connection);continue;}
      if(connection.mode==='read')existing.mode='read';
      for(const plan of this.state.plans)if(plan.sessionId===connection.sessionId&&plan.connectionId===connection.id)plan.connectionId=existing.id;
    }
    this.state.connections=unique;
  }
  async save() { const file=resolve(this.directory,'state.json'); await writeFile(file+'.tmp',JSON.stringify(this.state),{mode:0o600}); await rename(file+'.tmp',file); }
  connection({sessionId,connectionId}) { const connection=this.state.connections.find(row=>row.id===connectionId&&row.sessionId===sessionId); if(!connection)throw Error('找不到已授權資料夾');return connection; }
  async connect({sessionId,path,mode,excludes}) {
    if(!/^[0-9a-f-]{36}$/.test(sessionId)||!['read','readwrite'].includes(mode)||typeof path!=='string'||!isAbsolute(path))throw Error('無效的連接設定');
    validateExcludes(excludes);
    const root=await realpath(path);if(dirname(root)===root||!(await lstat(root)).isDirectory())throw Error('請選擇一般資料夾');
    const info=await lstat(root);
    if(this.state.connections.some(row=>row.sessionId===sessionId&&(row.root===root||info.ino>0&&row.device===info.dev&&row.inode===info.ino)))throw Error('這個聊天已連接此參考資料夾，請勿重複加入；如需更改權限，請先中斷連接後重新加入');
    const connection={id:randomUUID(),sessionId,name:basename(root),root,mode,device:info.dev,inode:info.ino,...(excludes?{excludes}:{})};
    this.state.connections.push(connection);await this.save();return connection;
  }
  /** 拒絕絕對路徑、父目錄逃逸及所有中間符號連結，並檢查根目錄未被替換。 */
  async path(connection,path,{missing=false}={}) {
    if(typeof path!=='string'||path.length>1000||path.includes('\0')||isAbsolute(path)||path.split(/[\\/]/).includes('..'))throw Error('無效的相對路徑');
    const root=await lstat(connection.root);if(!root.isDirectory()||root.isSymbolicLink()||root.dev!==connection.device||root.ino!==connection.inode||await realpath(connection.root)!==connection.root)throw Error('原資料夾已移動或替換，請重新連接');
    const target=resolve(connection.root,path);const rel=relative(connection.root,target);if(rel.startsWith('..')||isAbsolute(rel))throw Error('路徑超出授權資料夾');
    let current=connection.root;
    for(const part of rel.split(/[\\/]/).filter(Boolean)){current=resolve(current,part);try{if((await lstat(current)).isSymbolicLink())throw Error('不支援符號連結');}catch(error){if(missing&&error.code==='ENOENT')continue;throw error;}}
    return target;
  }
  async list(input) {
    const connection=this.connection(input);const excludes=effectiveExcludes(connection);const directory=await this.path(connection,input.path??'');const entries=await readdir(directory,{withFileTypes:true});
    return entries.filter(row=>visible(row.name)&&!row.isSymbolicLink()&&!isExcluded(relativePath(connection.root,resolve(directory,row.name)),excludes)).slice(0,500).map(row=>({name:row.name,type:row.isDirectory()?'directory':'file'}));
  }
  async read(input) {
    const connection=this.connection(input);const target=await this.path(connection,input.path);
    if(isExcluded(relativePath(connection.root,target),effectiveExcludes(connection)))throw Error('此路徑已被範本排除');
    const file=await open(target,constants.O_RDONLY|constants.O_NOFOLLOW);
    try { const info=await file.stat();if(!info.isFile()||info.size>20*1024*1024)throw Error('單檔讀取上限為 20 MB');const data=await file.readFile();return {name:basename(target),data:data.toString('base64')}; }finally{await file.close();}
  }
  /** 以廣度優先列出整棵樹，最多 6 層、2000 筆，讓模型一次掌握範本結構。 @param input 範圍與起點。 @returns 項目與是否截斷。 */
  async tree(input) {
    const connection=this.connection(input);const excludes=effectiveExcludes(connection);const start=await this.path(connection,input.path??'');
    const entries=[];const queue=[{directory:start,depth:0}];let truncated=false;
    while(queue.length&&!truncated){
      const {directory,depth}=queue.shift();
      const rows=(await readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name));
      for(const row of rows){
        if(!visible(row.name)||row.isSymbolicLink())continue;
        const full=resolve(directory,row.name);const rel=relativePath(connection.root,full);
        if(isExcluded(rel,excludes))continue;
        if(entries.length>=2000){truncated=true;break;}
        entries.push({path:rel,type:row.isDirectory()?'directory':'file'});
        if(row.isDirectory()&&depth<5)queue.push({directory:full,depth:depth+1});
      }
    }
    return {entries,truncated};
  }
  /** 範本設定時確認路徑存在且為一般資料夾，不建立任何連接。 @param input 主機絕對路徑。 @returns 實際路徑與是否有 AGENTS.md。 */
  async inspect({path}) {
    if(typeof path!=='string'||!isAbsolute(path))throw Error('請輸入主機絕對路徑');
    const root=await realpath(path);if(dirname(root)===root||!(await lstat(root)).isDirectory())throw Error('請選擇一般資料夾');
    const hasAgents=await lstat(resolve(root,'AGENTS.md')).then(info=>info.isFile()).catch(()=>false);
    return {root,name:basename(root),hasAgents};
  }
  /** 封閉的藍圖匯入，只讀已登記根目錄內明列的文字檔，整批受容量限制。 */
  async blueprintRead({ root, paths, excludes }) {
    validateExcludes(excludes);
    if (typeof root !== 'string' || !isAbsolute(root) || !Array.isArray(paths) || !paths.length || paths.length > 600) throw Error('無效的藍圖檔案清單');
    const info = await lstat(root);
    const connection = { root, device: info.dev, inode: info.ino, excludes };
    const files = [];
    let bytes = 0;
    for (const path of paths) {
      if (typeof path !== 'string' || !path.split('/').every(part => /^[a-zA-Z0-9._-]+$/.test(part) && part !== '.' && part !== '..')) throw Error('藍圖路徑無效');
      try {
        const target = await this.path(connection, path);
        const rel = relativePath(root, target);
        if (rel.split('/').some(part => (part.startsWith('.') && !visible(part)) || /\.(?:pem|key|p12|pfx)$/i.test(part)) || isExcluded(rel, effectiveExcludes(connection))) throw Error('已排除的檔案');
        const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const stat = await file.stat();
          if (!stat.isFile() || stat.nlink !== 1 || bytes + stat.size > 4 * 1024 * 1024) throw Error('檔案超出限制');
          const buffer = Buffer.alloc(stat.size + 1);
          const { bytesRead } = await file.read({ buffer });
          if (bytesRead !== stat.size || (await file.stat()).mtimeMs !== stat.mtimeMs) throw Error('檔案已改變');
          // 保留 BOM：藍圖的 .ps1 必須帶 UTF-8 BOM（Windows PowerShell 5.1 才讀得懂中文），去掉會讓建出的專案檢查失敗
          const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, bytesRead));
          if (text.includes('\0')) throw Error('只能匯入文字檔');
          bytes += bytesRead;
          files.push({ path, text });
        } finally { await file.close(); }
      } catch {
        throw Error(`無法讀取藍圖檔案 ${path}，請確認檔案存在、未排除、是一般 UTF-8 文字檔且整批不超過 4 MiB`);
      }
    }
    return files;
  }
  async fingerprint(path) { const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink()||info.nlink>1||info.size>20*1024*1024)throw Error('變更只支援 20 MB 以內、沒有硬連結的一般檔案');return createHash('sha256').update(await readFile(path)).digest('hex'); }
  async propose(input) {
    const connection=this.connection(input);if(connection.mode!=='readwrite')throw Error('此資料夾僅允許讀取');
    if(input.planId&&!/^[0-9a-f-]{36}$/.test(input.planId))throw Error('無效的清單識別碼');
    if(!Array.isArray(input.operations)||!input.operations.length||input.operations.length>100)throw Error('每次最多 100 項變更');
    const operations=[];const sources=new Set();const destinations=new Set();
    for(const operation of input.operations){
      if(!['move','mkdir','write'].includes(operation.type)||typeof operation.to!=='string'||!operation.to)throw Error('不支援此操作');
      const to=await this.path(connection,operation.to,{missing:true});if(to===connection.root||destinations.has(to))throw Error('目的位置重複');destinations.add(to);
      const exists=await lstat(to).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
      if(operation.type!=='write'&&exists)throw Error('目的位置已存在，不會覆寫');
      if(operation.type==='move'){
        const from=await this.path(connection,operation.from);if(sources.has(from)||destinations.has(from)||sources.has(to))throw Error('變更存在重複或循環路徑');sources.add(from);
        operations.push({type:'move',from:operation.from,to:operation.to,hash:await this.fingerprint(from)});
      }else if(operation.type==='write'){
        if(typeof operation.text!=='string'||Buffer.byteLength(operation.text)>1024*1024)throw Error('文字修改上限為 1 MB');
        operations.push({type:'write',to:operation.to,text:operation.text,hash:exists?await this.fingerprint(to):null});
      }else operations.push({type:'mkdir',to:operation.to});
    }
    const plan={id:input.planId??randomUUID(),sessionId:input.sessionId,connectionId:connection.id,state:'proposed',operations,applied:[],createdAt:new Date().toISOString()};
    const existing=this.state.plans.find(row=>row.id===plan.id);if(existing)return existing;
    this.state.plans.push(plan);await this.save();return plan;
  }
  /** 只有擁有者 HTTP 路由能呼叫；模型工具無套用能力。部分失敗保留已完成紀錄，不自動重播。 */
  async apply({sessionId,planId}) {
    const plan=this.state.plans.find(row=>row.id===planId&&row.sessionId===sessionId);if(!plan||plan.state!=='proposed')throw Error('此清單已處理或不存在');
    const connection=this.connection(plan);if(connection.mode!=='readwrite')throw Error('資料夾不允許修改');
    plan.state='applying';await this.save();
    try {
      for(const operation of plan.operations){
        const to=await this.path(connection,operation.to,{missing:true});
        if(operation.type==='mkdir')await mkdir(to);
        else if(operation.type==='move'){
          const from=await this.path(connection,operation.from);if(await this.fingerprint(from)!==operation.hash)throw Error('來源內容已變更，請重新產生清單');
          /** link 採原子 no-clobber，避免 rename 覆寫既有檔案；同一授權檔案系統內移動。 */
          await link(from,to);await unlink(from);
        }else {
          const exists=await lstat(to).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
          if(operation.hash===null&&exists||operation.hash!==null&&(!exists||await this.fingerprint(to)!==operation.hash))throw Error('檔案已變更，請重新產生清單');
          if(exists){const backup=resolve(this.directory,'backups',plan.id);await mkdir(backup,{recursive:true,mode:0o700});await copyFile(to,resolve(backup,String(plan.applied.length)));}
          await writeFile(to,operation.text,{flag:exists?'w':'wx'});
        }
        plan.applied.push({type:operation.type,from:operation.from,to:operation.to});await this.save();
      }
      plan.state='completed';
    }catch(error){plan.state='failed';plan.error=error.message;}
    await this.save();return plan;
  }
  /** 檢查匯出位置與資料夾名稱，不建立任何東西；建立聊天時預先確認，匯出時再檢查一次。 @param input 上層資料夾與新名稱。 @returns 將建立的資料夾絕對路徑。 */
  async exportTarget({parent,name}) {
    if(typeof parent!=='string'||!isAbsolute(parent))throw Error('請選擇匯出位置');
    if(typeof name!=='string'||!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name))throw Error('專案資料夾名稱只能使用小寫英數、點、底線與連字號');
    const base=await realpath(parent).catch(()=>{throw Error('匯出位置不存在，請重新選擇');});
    if(!(await lstat(base)).isDirectory())throw Error('匯出位置必須是資料夾');
    const root=resolve(base,name);
    if(await lstat(root).then(()=>true,()=>false))throw Error(`資料夾「${name}」已存在，請換一個名稱`);
    return root;
  }
  /** 匯出只建立全新資料夾；名稱限制為小寫英數，避免路徑與大小寫問題。 @param input 聊天、上層資料夾與新名稱。 @returns 匯出紀錄。 */
  async exportStart({sessionId,parent,name}) {
    if(!/^[0-9a-f-]{36}$/.test(sessionId??''))throw Error('無效聊天');
    const root=await this.exportTarget({parent,name});await mkdir(root).catch(error=>{throw error.code==='EEXIST'?Error(`資料夾「${name}」已存在，請換一個名稱`):error;});
    const info=await lstat(root);
    const record={id:randomUUID(),sessionId,root,device:info.dev,inode:info.ino,state:'writing',files:0,createdAt:new Date().toISOString()};
    this.state.exports.push(record);await this.save();return record;
  }
  /** 只接受同一聊天、仍在寫入中的匯出。 @param input 聊天與匯出識別碼。 @returns 匯出紀錄。 */
  exportRecord({sessionId,exportId}) { const record=this.state.exports.find(row=>row.id===exportId&&row.sessionId===sessionId);if(!record)throw Error('匯出不存在');if(record.state!=='writing')throw Error('匯出已結束');return record; }
  /** 第一段以 wx 建立新檔，後續段落附加；路徑檢查沿用連接的 symlink 與逃逸防護。 @param input 匯出、相對路徑與 base64 內容。 @returns 已建立檔案數。 */
  async exportFile({sessionId,exportId,path,data,append}) {
    const record=this.exportRecord({sessionId,exportId});
    if(typeof data!=='string')throw Error('無效的檔案內容');const buffer=Buffer.from(data,'base64');if(buffer.length>1024*1024)throw Error('單次寫入上限為 1 MB');
    const target=await this.path(record,path,{missing:true});if(target===record.root)throw Error('無效的相對路徑');
    await mkdir(dirname(target),{recursive:true});await this.path(record,relativePath(record.root,dirname(target)));
    await writeFile(target,buffer,{flag:append?'a':'wx'});
    if(!append)record.files+=1;await this.save();return {files:record.files};
  }
  /** 結束匯出；失敗時保留已寫入檔案供使用者檢查，不自動刪除。 @param input 匯出與是否失敗。 @returns 匯出紀錄。 */
  async exportFinish({sessionId,exportId,failed}) { const record=this.exportRecord({sessionId,exportId});record.state=failed?'failed':'completed';await this.save();return record; }
  async handle(method,input){
    if(method==='connect')return this.connect(input);
    if(method==='connections')return this.state.connections.filter(row=>row.sessionId===input.sessionId);
    if(method==='plans')return this.state.plans.filter(row=>row.sessionId===input.sessionId);
    if(method==='disconnect'){this.connection(input);this.state.connections=this.state.connections.filter(row=>row.id!==input.connectionId);await this.save();return {success:true};}
    if(method==='list')return this.list(input);
    if(method==='read')return this.read(input);
    if(method==='tree')return this.tree(input);
    if(method==='inspect')return this.inspect(input);
    if(method==='blueprintRead')return this.blueprintRead(input);
    if(method==='propose')return this.propose(input);
    if(method==='apply')return this.apply(input);
    if(method==='reject'){const plan=this.state.plans.find(row=>row.id===input.planId&&row.sessionId===input.sessionId);if(!plan||plan.state!=='proposed')throw Error('此清單已處理或不存在');plan.state='rejected';await this.save();return plan;}
    if(method==='exportCheck')return {root:await this.exportTarget(input)};
    if(method==='exportStart')return this.exportStart(input);
    if(method==='exportFile')return this.exportFile(input);
    if(method==='exportFinish')return this.exportFinish(input);
    throw Error('不支援此方法');
  }
}

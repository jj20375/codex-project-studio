/** @file 以暫存資料夾驗證本機檔案授權、待確認變更、資料保留及路徑隔離。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,readFile,symlink,rm,realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LocalFiles, globToRegExp, isExcluded } from '../scripts/local-files/store.mjs';
test('同聊天實際路徑去重，不因尾斜線、別名或不同權限新增；不同聊天與同名異路徑可獨立參考',async()=>{
  const temp=await mkdtemp(resolve(tmpdir(),'local-folders-'));try{
    const root=resolve(temp,'a/project');const other=resolve(temp,'b/project');await mkdir(root,{recursive:true});await mkdir(other,{recursive:true});await symlink(root,resolve(temp,'alias'));
    const store=new LocalFiles(resolve(temp,'state'));await store.init();const sessionId=randomUUID();
    const folder=await store.connect({sessionId,path:root,mode:'read'});
    for(const path of [root,root+'/',resolve(temp,'alias')])await assert.rejects(store.connect({sessionId,path,mode:'readwrite'}),/已連接此參考資料夾/);
    assert.equal(store.state.connections.length,1);assert.equal(store.connection({sessionId,connectionId:folder.id}).mode,'read');
    await store.connect({sessionId,path:other,mode:'read'});const otherSession=randomUUID();await store.connect({sessionId:otherSession,path:root,mode:'readwrite'});
    assert.equal((await store.handle('connections',{sessionId})).length,2);assert.equal((await store.handle('connections',{sessionId:otherSession})).length,1);
  }finally{await rm(temp,{recursive:true,force:true});}
});
test('既有重複連接重啟後合併，保留變更清單且不提升權限',async()=>{
  const temp=await mkdtemp(resolve(tmpdir(),'local-folders-'));try{
    const root=resolve(temp,'project');await mkdir(root);const state=resolve(temp,'state');const store=new LocalFiles(state);await store.init();const sessionId=randomUUID();
    const folder=await store.connect({sessionId,path:root,mode:'readwrite'});const duplicate={...folder,id:randomUUID(),mode:'read'};store.state.connections.push(duplicate);
    store.state.plans.push({id:randomUUID(),sessionId,connectionId:duplicate.id,state:'proposed',operations:[],applied:[]});await store.save();
    const restored=new LocalFiles(state);await restored.init();assert.equal(restored.state.connections.length,1);assert.equal(restored.state.connections[0].mode,'read');assert.equal(restored.state.plans[0].connectionId,folder.id);
    const again=new LocalFiles(state);await again.init();assert.equal(again.state.connections.length,1);assert.equal(again.state.plans.length,1);
  }finally{await rm(temp,{recursive:true,force:true});}
});
test('唯讀不能修改、不同聊天不能存取、重新啟動保留授權',async()=>{
  const temp=await mkdtemp(resolve(tmpdir(),'local-files-'));try{
    const root=resolve(temp,'folder');await mkdir(root);await writeFile(resolve(root,'a.txt'),'hello');
    const store=new LocalFiles(resolve(temp,'state'));await store.init();const sessionId=randomUUID();const folder=await store.connect({sessionId,path:root,mode:'read'});const input={sessionId,connectionId:folder.id};
    assert.equal(Buffer.from((await store.read({...input,path:'a.txt'})).data,'base64').toString(),'hello');
    await assert.rejects(store.propose({...input,operations:[{type:'mkdir',to:'new'}]}),/僅允許讀取/);
    await assert.rejects(store.list({...input,sessionId:randomUUID()}),/授權/);
    const restored=new LocalFiles(resolve(temp,'state'));await restored.init();assert.equal((await restored.list(input))[0].name,'a.txt');
  }finally{await rm(temp,{recursive:true,force:true});}
});
test('分類與文字修改必須先確認，防止重複套用並保留備份',async()=>{
  const temp=await mkdtemp(resolve(tmpdir(),'local-files-'));try{
    const root=resolve(temp,'folder');await mkdir(root);await writeFile(resolve(root,'a.txt'),'hello');
    const store=new LocalFiles(resolve(temp,'state'));await store.init();const sessionId=randomUUID();const folder=await store.connect({sessionId,path:root,mode:'readwrite'});const input={sessionId,connectionId:folder.id};
    const plan=await store.propose({...input,operations:[{type:'mkdir',to:'docs'},{type:'move',from:'a.txt',to:'docs/b.txt'}]});
    assert.equal(await readFile(resolve(root,'a.txt'),'utf8'),'hello');
    assert.equal((await store.apply({sessionId,planId:plan.id})).state,'completed');assert.equal(await readFile(resolve(root,'docs/b.txt'),'utf8'),'hello');
    await assert.rejects(store.apply({sessionId,planId:plan.id}),/已處理/);
    const edit=await store.propose({...input,operations:[{type:'write',to:'docs/b.txt',text:'updated'}]});await store.apply({sessionId,planId:edit.id});
    assert.equal(await readFile(resolve(temp,'state/backups',edit.id,'0'),'utf8'),'hello');assert.equal(await readFile(resolve(root,'docs/b.txt'),'utf8'),'updated');
    await store.handle('disconnect',input);await assert.rejects(store.list(input),/授權/);
  }finally{await rm(temp,{recursive:true,force:true});}
});
test('拒絕覆寫、檔案變更衝突、symlink 與目錄逃逸',async()=>{
  const temp=await mkdtemp(resolve(tmpdir(),'local-files-'));try{
    const root=resolve(temp,'folder');await mkdir(root);await writeFile(resolve(root,'a.txt'),'hello');await writeFile(resolve(root,'b.txt'),'keep');await writeFile(resolve(temp,'outside.txt'),'outside');
    await symlink(resolve(temp,'outside.txt'),resolve(root,'link.txt'));await symlink(temp,resolve(root,'outside'));
    const store=new LocalFiles(resolve(temp,'state'));await store.init();const sessionId=randomUUID();const folder=await store.connect({sessionId,path:root,mode:'readwrite'});const input={sessionId,connectionId:folder.id};
    for(const path of ['../outside.txt',resolve(temp,'outside.txt'),'link.txt','outside/outside.txt'])await assert.rejects(store.read({...input,path}));
    await assert.rejects(store.propose({...input,operations:[{type:'move',from:'a.txt',to:'b.txt'}]}),/目的位置已存在/);
    const plan=await store.propose({...input,operations:[{type:'move',from:'a.txt',to:'c.txt'}]});await writeFile(resolve(root,'a.txt'),'external edit');
    assert.equal((await store.apply({sessionId,planId:plan.id})).state,'failed');assert.equal(await readFile(resolve(root,'a.txt'),'utf8'),'external edit');
    assert.equal(await readFile(resolve(root,'b.txt'),'utf8'),'keep');
  }finally{await rm(temp,{recursive:true,force:true});}
});
test('排除樣式：** 跨層、* 不跨層，目錄本身也視為排除',()=>{
  assert.ok(globToRegExp('apps/api/src/legacy*').test('apps/api/src/legacy-db.ts'));
  assert.ok(!globToRegExp('apps/api/src/legacy*').test('apps/api/src/x/legacy.ts'));
  assert.ok(isExcluded('node_modules',['node_modules/**']));
  assert.ok(isExcluded('apps/web/node_modules/react/index.js',['**/node_modules/**']));
  assert.ok(isExcluded('.env',['**/.env']));assert.ok(isExcluded('apps/api/.env',['**/.env']));
  assert.ok(!isExcluded('.env.example',['**/.env']));
});
test('設定隱藏檔可見，其餘隱藏檔仍隱藏；範本連接套用排除並拒絕讀取被排除路徑',async()=>{
  const temp=await mkdtemp(resolve(tmpdir(),'local-tree-'));try{
    const root=resolve(temp,'template');
    for(const dir of ['apps/api/src','node_modules/x','.git','docs'])await mkdir(resolve(root,dir),{recursive:true});
    for(const [file,text] of [['AGENTS.md','# 規範'],['.gitignore','node_modules'],['.env','SECRET=1'],['.env.example','SECRET='],['.DS_Store','x'],['apps/api/src/main.ts','//'],['apps/api/src/legacy.ts','//'],['docs/a.md','a'],['node_modules/x/i.js','//']])await writeFile(resolve(root,file),text);
    const store=new LocalFiles(resolve(temp,'state'));await store.init();const sessionId=randomUUID();
    const folder=await store.connect({sessionId,path:root,mode:'read',excludes:['apps/api/src/legacy*','docs/**']});const input={sessionId,connectionId:folder.id};
    const names=(await store.list({...input,path:''})).map(row=>row.name).sort();
    assert.deepEqual(names,['.env.example','.gitignore','AGENTS.md','apps']);
    const tree=await store.tree({...input,path:''});
    assert.equal(tree.truncated,false);
    assert.deepEqual(tree.entries.map(row=>row.path).sort(),['.env.example','.gitignore','AGENTS.md','apps','apps/api','apps/api/src','apps/api/src/main.ts']);
    await assert.rejects(store.read({...input,path:'apps/api/src/legacy.ts'}),/已被範本排除/);
    await assert.rejects(store.read({...input,path:'.env'}),/已被範本排除/);
    assert.equal(Buffer.from((await store.read({...input,path:'AGENTS.md'})).data,'base64').toString(),'# 規範');
    await assert.rejects(store.connect({sessionId:randomUUID(),path:root,mode:'read',excludes:['../x']}),/排除樣式/);
  }finally{await rm(temp,{recursive:true,force:true});}
});
test('一般參考資料夾不套用預設排除，維持既有行為',async()=>{
  const temp=await mkdtemp(resolve(tmpdir(),'local-tree-'));try{
    const root=resolve(temp,'docs');await mkdir(resolve(root,'dist'),{recursive:true});await writeFile(resolve(root,'dist/a.txt'),'a');
    const store=new LocalFiles(resolve(temp,'state'));await store.init();const sessionId=randomUUID();
    const folder=await store.connect({sessionId,path:root,mode:'read'});
    assert.deepEqual((await store.tree({sessionId,connectionId:folder.id,path:''})).entries.map(row=>row.path),['dist','dist/a.txt']);
  }finally{await rm(temp,{recursive:true,force:true});}
});
test('inspect 回傳實際路徑與是否有 AGENTS.md',async()=>{
  const temp=await mkdtemp(resolve(tmpdir(),'local-inspect-'));try{
    const root=resolve(temp,'template');await mkdir(root);
    const store=new LocalFiles(resolve(temp,'state'));await store.init();
    assert.equal((await store.inspect({path:root})).hasAgents,false);
    await writeFile(resolve(root,'AGENTS.md'),'#');
    const result=await store.inspect({path:root+'/'});assert.equal(result.hasAgents,true);assert.equal(result.name,'template');
    await assert.rejects(store.inspect({path:'relative'}),/絕對路徑/);
  }finally{await rm(temp,{recursive:true,force:true});}
});
test('匯出只建立新資料夾、不覆寫、支援分段寫入，重啟後未完成的匯出標為失敗',async()=>{
  const temp=await mkdtemp(resolve(tmpdir(),'local-export-'));try{
    const parent=resolve(temp,'projects');await mkdir(resolve(parent,'taken'),{recursive:true});
    const state=resolve(temp,'state');const store=new LocalFiles(state);await store.init();const sessionId=randomUUID();
    await assert.rejects(store.handle('exportStart',{sessionId,parent,name:'taken'}),/資料夾「taken」已存在/);
    await assert.rejects(store.handle('exportStart',{sessionId,parent,name:'Bad Name'}),/小寫/);
    const record=await store.handle('exportStart',{sessionId,parent,name:'new-app'});
    const input={sessionId,exportId:record.id};
    await store.handle('exportFile',{...input,path:'apps/api/src/main.ts',data:Buffer.from('part1-').toString('base64'),append:false});
    await store.handle('exportFile',{...input,path:'apps/api/src/main.ts',data:Buffer.from('part2').toString('base64'),append:true});
    await store.handle('exportFile',{...input,path:'empty.txt',data:'',append:false});
    await assert.rejects(store.handle('exportFile',{...input,path:'empty.txt',data:'',append:false}),/EEXIST/);
    await assert.rejects(store.handle('exportFile',{...input,path:'../escape.txt',data:'',append:false}),/無效的相對路徑/);
    await assert.rejects(store.handle('exportFile',{...input,sessionId:randomUUID(),path:'x.txt',data:'',append:false}),/匯出不存在/);
    assert.equal(await readFile(resolve(parent,'new-app/apps/api/src/main.ts'),'utf8'),'part1-part2');
    const done=await store.handle('exportFinish',{...input,failed:false});assert.equal(done.state,'completed');assert.equal(done.files,2);
    await assert.rejects(store.handle('exportFile',{...input,path:'late.txt',data:'',append:false}),/已結束/);
    const pending=await store.handle('exportStart',{sessionId,parent,name:'half'});
    const restored=new LocalFiles(state);await restored.init();
    assert.equal(restored.state.exports.find(row=>row.id===pending.id).state,'failed');
  }finally{await rm(temp,{recursive:true,force:true});}
});
test('blueprintRead 可讀 studio 規範與 .gitattributes，仍拒絕 .env、.git、.ssh 等隱藏路徑',async()=>{
  const temp=await realpath(await mkdtemp(resolve(tmpdir(),'local-blueprint-')));try{
    const root=resolve(temp,'template');
    for(const dir of ['.studio/recipes/api-module','.git','.ssh'])await mkdir(resolve(root,dir),{recursive:true});
    for(const [file,text] of [['.studio/conventions.json','{}'],['.studio/recipes/api-module/recipe.json','{}'],['.gitattributes','.studio/hooks/* text eol=lf\n'],['.env','SECRET=1'],['.git/config','[core]'],['.ssh/x','key']])await writeFile(resolve(root,file),text);
    const store=new LocalFiles(resolve(temp,'state'));
    const files=await store.blueprintRead({root,paths:['.studio/conventions.json','.studio/recipes/api-module/recipe.json','.gitattributes'],excludes:[]});
    assert.deepEqual(files.map(file=>file.path),['.studio/conventions.json','.studio/recipes/api-module/recipe.json','.gitattributes']);
    assert.equal(files[2].text,'.studio/hooks/* text eol=lf\n');
    for(const path of ['.env','.git/config','.ssh/x'])await assert.rejects(store.blueprintRead({root,paths:[path],excludes:[]}),/無法讀取藍圖檔案/,path);
  }finally{await rm(temp,{recursive:true,force:true});}
});
test('預先檢查匯出位置：位置須存在、名稱合法、資料夾不可已存在，且檢查本身不建立任何東西',async()=>{
  const temp=await mkdtemp(resolve(tmpdir(),'local-export-check-'));try{
    const parent=resolve(temp,'projects');await mkdir(resolve(parent,'taken'),{recursive:true});
    const store=new LocalFiles(resolve(temp,'state'));await store.init();
    const ok=await store.handle('exportCheck',{parent,name:'new-app'});
    assert.equal(ok.root,resolve(await realpath(parent),'new-app'));
    await assert.rejects(readFile(resolve(parent,'new-app','x')),/ENOENT/);
    await assert.rejects(store.handle('exportCheck',{parent,name:'taken'}),/資料夾「taken」已存在/);
    await assert.rejects(store.handle('exportCheck',{parent,name:'Bad Name'}),/小寫/);
    await assert.rejects(store.handle('exportCheck',{parent:resolve(temp,'missing'),name:'new-app'}),/不存在/);
    await assert.rejects(store.handle('exportCheck',{parent:'relative',name:'new-app'}),/匯出位置/);
  }finally{await rm(temp,{recursive:true,force:true});}
});

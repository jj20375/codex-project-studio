/** @file 真實 MariaDB 與 mock Codex 的整合驗證：認證、上傳、排程、官方事件去重及限額後重啟續跑。 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, cp, readFile, mkdir, writeFile, symlink, realpath, readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
const root = process.cwd();
const envFile = resolve('.runtime/integration.env');
const text = await readFile(envFile, 'utf8');
const settings = Object.fromEntries(text.split(/\r?\n/).filter(line => line && !line.startsWith('#')).map(line => { const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)]; }));
assert.match(settings.DB_NAME, /_test$/, '整合測試只能使用 _test 專用資料庫');
const env = { ...process.env, ...settings };
/** runner 的建案與試建需要 studio.mjs；以絕對路徑指定（.env 內相對 apps/runner 的路徑在此以專案根目錄為工作目錄時會失效），信任的 typescript 取專案根目錄的 node_modules。 */
env.STUDIO_BIN=resolve(root,'packages/studio-kit/dist/studio.mjs');env.STUDIO_TRUSTED_TYPESCRIPT_DIR=root;
try { await access(env.STUDIO_BIN); } catch { throw new Error('找不到 studio.mjs，請先執行 npm run build -w packages/studio-kit 再跑整合測試'); }
/** 本機檔案測試只使用測試專用狀態與暫存資料夾。 */
env.LOCAL_FILES_SECRET=randomBytes(32).toString('hex');env.LOCAL_FILES_URL='http://127.0.0.1:3342';
env.LOCAL_FILES_ENV=resolve('.runtime/integration/local-files.env');env.LOCAL_FILES_STATE_DIR=resolve('.runtime/integration/local-files');
await mkdir(resolve('.runtime/integration'),{recursive:true});await writeFile(env.LOCAL_FILES_ENV,`LOCAL_FILES_SECRET=${env.LOCAL_FILES_SECRET}\nLOCAL_FILES_PORT=3342\nLOCAL_FILES_HOST=127.0.0.1\n`,{mode:0o600});
/** 會隨每次執行新增項目的資料夾（只限 .runtime/integration 底下，設定指到別處時不清理）：測試根目錄（範例、匯出、升級來源）、工作區、上傳、資料與已發布藍圖。 */
const scratchDirs=[resolve('.runtime/integration'),settings.WORKSPACE_DIR,settings.UPLOAD_DIR,settings.DATA_DIR,settings.DATA_DIR&&resolve(settings.DATA_DIR,'blueprints')].filter(dir=>dir&&(dir===resolve('.runtime/integration')||dir.startsWith(resolve('.runtime/integration')+'/')));
/** 列出每個資料夾目前的項目；不存在的資料夾視為空。 @returns 資料夾到項目名稱集合的對照。 */
async function snapshot(){return new Map(await Promise.all(scratchDirs.map(async dir=>[dir,new Set(await readdir(dir).catch(()=>[]))])));}
/** 執行前已存在的項目；成功後只刪除這次新增的，不動既有資料。 */
const existing=await snapshot();
/** 刪除這次執行新增的項目，避免每跑一次就累積上百 MB；先處理較深的資料夾，再處理上層。 */
async function cleanupScratch(){
 for(const dir of [...scratchDirs].reverse()){const before=existing.get(dir)??new Set();for(const name of await readdir(dir).catch(()=>[]))if(!before.has(name))await rm(resolve(dir,name),{recursive:true,force:true});}
}
let runner; let backend; let localHost;
let output = '';
function start(file) { const child = spawn(process.execPath, [file], { cwd: root, env, stdio: ['ignore','pipe','pipe'] }); child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; }); return child; }
async function stop(child) { if (!child || child.exitCode !== null) return; child.kill('SIGTERM'); await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise(resolve => setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000))]); }
async function poll(check, description, timeout = 25_000) { const end = Date.now() + timeout; while (Date.now() < end) { try { const value=await check();if(value)return value; } catch {} await new Promise(resolve=>setTimeout(resolve,250)); } throw new Error('逾時：'+description); }
let cookie='';
async function request(path, { body, method='GET', auth=true, csrf=true }={}) {
 const headers = { ...(auth?{cookie}:{}), ...(csrf?{'x-workspace-client':'web'}:{}) };
 if(body && !(body instanceof FormData))headers['Content-Type']='application/json';
 const response=await fetch('http://127.0.0.1:3301/api'+path,{method,headers,body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
 return response;
}
async function json(path, options) { const response=await request(path,options);const body=await response.json(); assert.ok(response.ok,`${path}: ${JSON.stringify(body)}`);return body; }
try {
 const migration=start('apps/api/dist/migrate.js');await new Promise((resolve,reject)=>migration.on('exit',code=>code===0?resolve():reject(new Error('Migration failed'))));
 localHost=start('scripts/local-files.mjs');runner=start('apps/runner/dist/main.js');backend=start('apps/api/dist/main.js');
 await poll(async()=> (await request('/auth/status')).ok, '後端啟動');
 assert.equal((await request('/sessions',{auth:false})).status,401);
 assert.equal((await request('/auth/login',{method:'POST',csrf:false,body:{password:settings.ADMIN_PASSWORD}})).status,403);
 const signed=await request('/auth/login',{method:'POST',body:{password:settings.ADMIN_PASSWORD}}); assert.equal(signed.status,201);cookie=signed.headers.get('set-cookie').split(';')[0];assert.ok(signed.headers.get('set-cookie').includes('HttpOnly'));
 console.log('PASS：認證、HttpOnly cookie 與寫入來源驗證');
 const models=await json('/models');assert.equal(models[0].model,'mock-codex');
 const invalidModel=await request('/sessions',{method:'POST',body:{title:'bad',model:'invented',effort:'ultra'}});assert.equal(invalidModel.status,400);
 const session=await json('/sessions',{method:'POST',body:{title:'限額重啟測試（MOCK）',model:'mock-codex',effort:'medium'}});
 const invalid=new FormData();invalid.append('files',new Blob(['not a pdf'],{type:'application/pdf'}),'fake.pdf');assert.equal((await request('/attachments',{method:'POST',body:invalid})).status,400);
 const tooMany=new FormData();for(let i=0;i<11;i++)tooMany.append('files',new Blob(['%PDF-1.7\n']),`test${i}.pdf`);assert.equal((await request('/attachments',{method:'POST',body:tooMany})).status,400);
 const valid=new FormData();valid.append('files',new Blob(['%PDF-1.7\n']), 'document.pdf');const files=await json('/attachments',{method:'POST',body:valid});assert.equal(files.length,1);
 assert.equal((await request(`/sessions/${session.id}/messages`,{method:'POST',body:{prompt:'x',attachments:Array(11).fill(files[0].id)}})).status,400);
 console.log('PASS：附件內容簽章、十檔上限與伺服器輸入驗證');
 const feature=await json('/features',{method:'POST',body:{name:'測試功能',prompt:'SNAPSHOT_ORIGINAL'}});
 const job=await json(`/sessions/${session.id}/messages`,{method:'POST',body:{prompt:'QUOTA_TEST 完成此持久任務',attachments:[files[0].id],featureId:feature.id}});
 await json(`/features/${feature.id}`,{method:'PATCH',body:{name:'測試功能',prompt:'SNAPSHOT_CHANGED'}});
 const waiting=await poll(async()=>{const detail=await json(`/sessions/${session.id}`);return detail.jobs.find(j=>j.id===job.id&&j.state==='waiting_quota')?detail:null;},'額度暫停');
 assert.ok(waiting.session.threadId);const originalThread=waiting.session.threadId;
 console.log('PASS：官方限額錯誤保存 waiting_quota 與 thread ID');
 await stop(backend);backend=undefined;
 await stop(runner);runner=undefined;
 runner=start('apps/runner/dist/main.js');backend=start('apps/api/dist/main.js');
 await poll(async()=> (await request('/auth/status')).ok, '重啟完成');
 const completed=await poll(async()=>{const detail=await json(`/sessions/${session.id}`);return detail.jobs.find(j=>j.id===job.id&&j.state==='completed')?detail:null;},'恢復後接續任務',30000);
 assert.equal(completed.session.threadId,originalThread);assert.equal(completed.jobs[0].attempts,2);assert.equal(completed.messages.filter(message=>message.role==='user').length,1);assert.equal(completed.messages.filter(message=>message.role==='assistant').length,1);assert.equal(completed.session.usage.totalTokens,120);
 const mockState=JSON.parse(await readFile(resolve(settings.CODEX_STATE_DIR,'mock-state.json'),'utf8'));assert.ok(mockState.threads[originalThread].developerInstructions.includes('SNAPSHOT_ORIGINAL'));assert.ok(!mockState.threads[originalThread].developerInstructions.includes('SNAPSHOT_CHANGED'));
 const dashboard=await json('/usage/dashboard');assert.equal(dashboard.events.filter(event=>event.sessionId===session.id).reduce((sum,event)=>sum+event.usage.totalTokens,0),120);
 const executions=(await json('/executions')).filter(execution=>execution.jobId===job.id);
 assert.equal(executions.length,2);assert.ok(executions.every(execution=>execution.model==='mock-codex'&&execution.effort==='medium'));
 assert.equal(executions.reduce((sum,execution)=>sum+(execution.usage?.totalTokens??0),0),120);
 await json(`/sessions/${session.id}`,{method:'PATCH',body:{title:session.title,model:'mock-codex',effort:'high'}});
 assert.ok((await json('/executions')).filter(execution=>execution.jobId===job.id).every(execution=>execution.effort==='medium'));
 assert.equal(dashboard.executions.filter(execution=>execution.jobId===job.id).length,2);
 console.log('PASS：每次續跑保存模型與強度；用量重送不重複累加；切換強度不改寫歷史');
 console.log('PASS：API + runner 同時重啟後接續原 thread；dashboard 重複用量事件不重複計數；功能指示保留快照');
 const proposal=await json(`/sessions/${session.id}/schedules`,{method:'POST',body:{title:'測試排程',prompt:'SCHEDULE_TEST',runAt:new Date(Date.now()+1500).toISOString(),intervalMinutes:null}});
 assert.equal(proposal.state,'proposed');await new Promise(resolve=>setTimeout(resolve,1800));let detail=await json(`/sessions/${session.id}`);assert.equal(detail.jobs.length,1);
 await json(`/schedules/${proposal.id}`,{method:'PATCH',body:{state:'active'}});
 await poll(async()=>{const d=await json(`/sessions/${session.id}`);return d.jobs.length===2&&d.jobs.every(j=>j.state==='completed');},'排程完成');
 const schedules=await json('/schedules');assert.equal(schedules.find(s=>s.id===proposal.id).state,'completed');
 console.log('PASS：排程提案確認前不執行、確認後只建立一次工作');
 const natural=await json(`/sessions/${session.id}/messages`,{method:'POST',body:{prompt:'NATURAL_SCHEDULE_TEST 明天建立排程'}});
 await poll(async()=>{const d=await json(`/sessions/${session.id}`);return d.jobs.find(job=>job.id===natural.id&&job.state==='completed');},'聊天排程工具完成');
 const proposals=(await json('/schedules')).filter(schedule=>schedule.sessionId===session.id&&schedule.title==='聊天排程提案（MOCK）');assert.equal(proposals.length,1);assert.equal(proposals[0].state,'proposed');
 console.log('PASS：聊天動態工具建立待確認提案，重送 callId 不重複建立');
 const cancelled=await json(`/sessions/${session.id}/messages`,{method:'POST',body:{prompt:'CANCEL_TEST'}});
 await poll(async()=>{const d=await json(`/sessions/${session.id}`);return d.jobs.find(job=>job.id===cancelled.id&&job.state==='running');},'可取消任務啟動');
 await json(`/jobs/${cancelled.id}/cancel`,{method:'POST'});await new Promise(resolve=>setTimeout(resolve,2200));
 assert.equal((await json(`/sessions/${session.id}`)).jobs.find(job=>job.id===cancelled.id).state,'cancelled');
 console.log('PASS：使用者取消持久保存，不會被延遲完成事件覆蓋');
 const workspace=resolve(settings.WORKSPACE_DIR,session.id);await mkdir(workspace,{recursive:true});await writeFile(resolve(workspace,'result.txt'),'ok');await symlink(resolve(root,'.env'),resolve(workspace,'escape.env')).catch(()=>{});
 assert.equal((await request(`/sessions/${session.id}/download?path=result.txt`)).status,200);
 assert.equal((await request(`/sessions/${session.id}/download?path=escape.env`)).status,404);
 assert.equal((await request(`/sessions/${session.id}/download?path=../../../../.env`)).status,404);
 await writeFile(resolve(workspace,'result.md'),'# 預覽測試\n\nMarkdown 內容');
 await writeFile(resolve(workspace,'index.html'),'<html><style>body{color:green}</style><h1>預覽</h1><script>parent.location="/"</script></html>');
 assert.equal((await json(`/sessions/${session.id}/content?path=result.md`)).text,'# 預覽測試\n\nMarkdown 內容');
 assert.equal((await request(`/sessions/${session.id}/content?path=escape.env`)).status,404);
 const htmlPreview=await request(`/sessions/${session.id}/preview/index.html`);
 assert.equal(htmlPreview.status,200);assert.ok(htmlPreview.headers.get('content-type').includes('text/html'));
 assert.ok(htmlPreview.headers.get('content-security-policy').includes("default-src 'none'"));
 assert.ok(htmlPreview.headers.get('content-security-policy').includes('sandbox allow-same-origin'));
 assert.ok(!htmlPreview.headers.get('content-security-policy').includes('allow-scripts'));
 assert.equal((await request(`/sessions/${session.id}/preview/escape.env`)).status,404);
 assert.equal((await request(`/sessions/${session.id}/content?path=result.md`,{auth:false})).status,401);
 await writeFile(resolve(workspace,'large.txt'),'x'.repeat(1024*1024+1));
 assert.equal((await request(`/sessions/${session.id}/content?path=large.txt`)).status,400);
 await writeFile(resolve(workspace,'binary.dat'),Buffer.from([0,255,0,1]));
 assert.equal((await request(`/sessions/${session.id}/content?path=binary.dat`)).status,400);
 console.log('PASS：文字／HTML 預覽、禁止腳本、登入與 symlink 隔離、大小及二進位限制');
 console.log('PASS：工作區下載與 symlink / 路徑穿越防護');
 const localRoot=resolve('.runtime/integration/local-fixture-'+session.id);await mkdir(localRoot,{recursive:true});await writeFile(resolve(localRoot,'source.txt'),'LOCAL FIXTURE');
 const folder=await json(`/sessions/${session.id}/local-folders`,{method:'POST',body:{path:localRoot,mode:'readwrite'}});
 assert.equal((await request(`/sessions/${session.id}/local-folders`,{method:'POST',body:{path:localRoot+'/',mode:'read'}})).status,400);
 const sessionFolders=await json(`/sessions/${session.id}/local-folders`);assert.equal(sessionFolders.length,1);assert.equal(sessionFolders[0].id,folder.id);assert.equal(sessionFolders[0].mode,'readwrite');
 const localJob=await json(`/sessions/${session.id}/messages`,{method:'POST',body:{prompt:'LOCAL_FILES_TEST '+folder.id}});
 const localPlans=await poll(async()=>{const plans=await json(`/sessions/${session.id}/local-plans`);return plans.length?plans:null;},'本機工具建立待確認清單');
 assert.equal(await readFile(resolve(localRoot,'source.txt'),'utf8'),'LOCAL FIXTURE');assert.equal(localPlans.length,1);
 await poll(async()=>{const detail=await json(`/sessions/${session.id}`);return detail.jobs.find(job=>job.id===localJob.id&&job.state==='completed');},'本機工具執行完成');
 const fixtureFiles=await json(`/sessions/${session.id}/artifacts`);assert.ok(fixtureFiles.some(file=>file.path.startsWith('local-inputs/')));
 const applied=await json(`/sessions/${session.id}/local-plans/${localPlans[0].id}/apply`,{method:'POST'});assert.equal(applied.state,'completed');assert.equal(await readFile(resolve(localRoot,'classified/renamed.txt'),'utf8'),'LOCAL FIXTURE');
 assert.equal((await request(`/sessions/${session.id}/local-plans/${localPlans[0].id}/apply`,{method:'POST'})).status,400);
 await json(`/sessions/${session.id}/local-folders/${folder.id}/disconnect`,{method:'POST'});
 assert.equal((await json(`/sessions/${session.id}/local-folders`)).length,0);
 console.log('PASS：主機檔案工具讀取副本、提案去重、確認前不修改、套用後原檔分類改名及中斷連接');
 const templateRoot=resolve('.runtime/integration/template-fixture-'+session.id);await mkdir(resolve(templateRoot,'apps/api/src'),{recursive:true});
 await writeFile(resolve(templateRoot,'AGENTS.md'),'# 規範');await writeFile(resolve(templateRoot,'apps/api/src/legacy.ts'),'//');await writeFile(resolve(templateRoot,'.env'),'SECRET=1');
 assert.equal((await request('/templates',{method:'POST',body:{name:'缺規範',path:localRoot}})).status,400);
 assert.equal((await request('/templates',{method:'POST',body:{name:'逃逸',path:templateRoot,excludes:['../x']}})).status,400);
 const template=await json('/templates',{method:'POST',body:{name:'測試範本',path:templateRoot+'/',excludes:['apps/api/src/legacy*']}});
 assert.equal(template.root,await realpath(templateRoot));assert.ok((await json('/templates')).some(row=>row.id===template.id));
 assert.equal((await request('/sessions',{method:'POST',body:{title:'x',model:'mock-codex',effort:'medium',templateId:'7b3a75a4-0787-48c1-821b-61729c7e2238'}})).status,404);
 const projectSession=await json('/sessions',{method:'POST',body:{title:'新專案',model:'mock-codex',effort:'medium',templateId:template.id}});assert.equal(projectSession.templateId,template.id);
 const projectFolders=await json(`/sessions/${projectSession.id}/local-folders`);assert.equal(projectFolders.length,1);assert.equal(projectFolders[0].mode,'read');assert.deepEqual(projectFolders[0].excludes,['apps/api/src/legacy*']);
 assert.equal((await request(`/sessions/${projectSession.id}`,{method:'PATCH',body:{title:'改名',model:'mock-codex',effort:'medium',templateId:null}})).status,400);
 const projectJob=await json(`/sessions/${projectSession.id}/messages`,{method:'POST',body:{prompt:'我想建立一個新專案'}});
 await poll(async()=>{const detail=await json(`/sessions/${projectSession.id}`);return detail.jobs.find(job=>job.id===projectJob.id&&job.state==='completed');},'範本聊天執行完成');
 const projectThread=(await json(`/sessions/${projectSession.id}`)).session.threadId;
 const projectInstructions=JSON.parse(await readFile(resolve(settings.CODEX_STATE_DIR,'mock-state.json'),'utf8')).threads[projectThread].developerInstructions;
 assert.ok(projectInstructions.includes(`connectionId=${projectFolders[0].id}`));assert.ok(projectInstructions.includes('「測試範本」'));
 const normalThread=(await json(`/sessions/${session.id}`)).session.threadId;
 assert.ok(!JSON.parse(await readFile(resolve(settings.CODEX_STATE_DIR,'mock-state.json'),'utf8')).threads[normalThread].developerInstructions.includes('建立新專案」模式'));
 console.log('PASS：範本需 AGENTS.md 與相對排除樣式、從範本建立聊天唯讀連接並注入指示、一般聊天不受影響');
 const offered=await json(`/templates/${template.id}/capabilities`);assert.ok((await json('/capabilities')).items.length>=offered.items.length);assert.ok(offered.defaults.includes('permissions'));assert.equal(offered.templateVersion,1);
 assert.ok(projectSession.selection.capabilities.includes('audit-log'),'未指定勾選時採範本預設並連帶加入依賴');assert.ok(projectInstructions.includes('■ 角色權限與資料範圍（permissions；僅規範就緒'));assert.ok(!projectInstructions.includes('■ 受控附件'));
 const preview=await json(`/templates/${template.id}/resolve`,{method:'POST',body:{selected:['controlled-files','topology-single','topology-multisite']}});
 assert.ok(preview.added.some(entry=>entry.id==='permissions'&&entry.requiredBy==='controlled-files'));assert.equal(preview.conflicts.length,1);
 const sessionBody={title:'勾選',model:'mock-codex',effort:'medium'};
 assert.equal((await request('/sessions',{method:'POST',body:{...sessionBody,templateId:template.id,capabilities:['topology-single','topology-multisite']}})).status,400);
 assert.equal((await request('/sessions',{method:'POST',body:{...sessionBody,templateId:template.id,capabilities:['no-such']}})).status,400);
 assert.equal((await request('/sessions',{method:'POST',body:{...sessionBody,capabilities:['public-site']}})).status,400);
 const chosenSession=await json('/sessions',{method:'POST',body:{...sessionBody,templateId:template.id,capabilities:['public-site']}});
 assert.deepEqual(chosenSession.selection.capabilities,['naming-zh','semantic-comments','data-naming','layering-contracts','reusable-ui','auth-login','audit-log','permissions','public-site','db-mariadb']);
 const templateBody={name:'測試範本',path:templateRoot,excludes:['apps/api/src/legacy*']};
 assert.equal((await request(`/templates/${template.id}`,{method:'PATCH',body:{...templateBody,capabilities:{'semantic-comments':'off'}}})).status,400);
 assert.equal((await json(`/templates/${template.id}`,{method:'PATCH',body:{...templateBody,capabilities:{permissions:'off','public-site':'off'}}})).version,2);
 assert.equal((await json(`/templates/${template.id}`,{method:'PATCH',body:{...templateBody,capabilities:{'public-site':'off',permissions:'off'}}})).version,2,'設定未變時不產生新版本');
 assert.ok(!(await json(`/templates/${template.id}/capabilities`)).defaults.includes('permissions'));
 assert.equal((await request('/sessions',{method:'POST',body:{...sessionBody,templateId:template.id,capabilities:['public-site']}})).status,400);
 assert.deepEqual((await json(`/sessions/${chosenSession.id}`)).session.selection,{catalogVersion:offered.catalogVersion,templateVersion:1,capabilities:chosenSession.selection.capabilities},'已建立的聊天保留當時的快照');
 console.log('PASS：能力目錄、相依預覽、互斥與未提供的組合被伺服器拒絕、範本設定改版與聊天快照');
 const blueprintSource=resolve('blueprints/astro-nestjs');
 const blueprintTemplate=await json('/templates',{method:'POST',body:{name:'架構藍圖測試',path:blueprintSource}});
 const blueprintBase=`/templates/${blueprintTemplate.id}/blueprints`;
 assert.deepEqual(await json(blueprintBase),[]);
 const draft=await json(blueprintBase+'/draft');
 assert.ok(draft.files.includes('.studio/conventions.json'));
 assert.equal((await request(blueprintBase,{method:'POST',body:{digest:'0'.repeat(64)}})).status,409);
 await json(blueprintBase,{method:'POST',body:{digest:draft.digest}});
 assert.equal((await request(blueprintBase,{method:'POST',body:{digest:draft.digest}})).status,409);
 const setup={version:draft.version,name:'demo-portal',selected:['public-site']};
 const plan=await json(blueprintBase+'/plan',{method:'POST',body:setup});
 assert.deepEqual(plan.modules,[{id:'public-site',version:'1.0.0'}]);
 const managed=await json('/sessions',{method:'POST',body:{...sessionBody,templateId:blueprintTemplate.id,capabilities:setup.selected,blueprint:{version:setup.version,name:setup.name,digest:plan.digest}}});
 const managedProject=`/sessions/${managed.id}/blueprint`;
 assert.equal(managed.selection.blueprint.digest,draft.digest);
 const savedLock=JSON.parse(await readFile(resolve(settings.WORKSPACE_DIR,managed.id,'project/.studio/lock.json'),'utf8'));
 assert.ok(savedLock&&typeof savedLock==='object','建案後產生 studio 鎖定檔');
 const audit=await json(managedProject+'/audit');
 assert.equal(audit.ok,true);
 assert.deepEqual(audit.findings,[]);
 const recipes=await json(managedProject+'/recipes');
 assert.ok(recipes.recipes.some(recipe=>recipe.id==='api-module'));
 const featureSetup={recipe:'api-module',name:'customer-records'};
 const generatedPlan=await json(managedProject+'/features',{method:'POST',body:featureSetup});
 assert.ok(generatedPlan.report.create.includes('apps/api/src/modules/customer-records/customer-records.controller.ts'));
 const appliedFeature=await json(managedProject+'/features',{method:'POST',body:{...featureSetup,digest:generatedPlan.digest}});
 assert.equal(appliedFeature.report.applied,true);
 assert.deepEqual(appliedFeature.report.create,generatedPlan.report.create);
 assert.equal((await request(managedProject+'/features',{method:'POST',body:{...featureSetup,digest:generatedPlan.digest}})).status,409,'同名功能不覆寫：清單已變更，須重新預覽');
 assert.deepEqual((await json(managedProject+'/audit')).findings,[]);
 console.log('PASS：藍圖預覽與發布、鎖定版本建案、選配模組、架構驗收與功能新增不覆寫');
 const upgradeSource=resolve('.runtime/integration/blueprint-upgrade-'+randomBytes(4).toString('hex'));
 await cp(blueprintSource,upgradeSource,{recursive:true});
 const upgradeTemplate=await json('/templates',{method:'POST',body:{name:'藍圖升級測試',path:upgradeSource}});
 const upgradeBase=`/templates/${upgradeTemplate.id}/blueprints`;
 const firstDraft=await json(upgradeBase+'/draft');
 // 新版本號取範例藍圖的下一個次版號，範例藍圖本身升版時不用跟著改
 const nextVersion=firstDraft.version.replace(/^(\d+)\.(\d+)\.\d+$/,(_,major,minor)=>`${major}.${Number(minor)+1}.0`);
 await json(upgradeBase,{method:'POST',body:{digest:firstDraft.digest}});
 const upgradeSetup={version:firstDraft.version,name:'upgrade-portal',selected:['public-site']};
 const upgradePlan=await json(upgradeBase+'/plan',{method:'POST',body:upgradeSetup});
 const upgradeSession=await json('/sessions',{method:'POST',body:{...sessionBody,templateId:upgradeTemplate.id,capabilities:upgradeSetup.selected,blueprint:{version:upgradeSetup.version,name:upgradeSetup.name,digest:upgradePlan.digest}}});
 const upgradeProject=`/sessions/${upgradeSession.id}/blueprint`;
 // 發布 v2：提高版本並修改規範說明與一個功能範本的說明
 const bump=async(path,change)=>{const file=resolve(upgradeSource,path);await writeFile(file,JSON.stringify(change(JSON.parse(await readFile(file,'utf8'))),null,2)+'\n');};
 await bump('architecture.blueprint.json',value=>({...value,version:nextVersion}));
 await bump('.studio/conventions.json',value=>({...value,version:nextVersion,description:(value.description??'')+`（${nextVersion}）`}));
 await bump('.studio/recipes/ui-component/recipe.json',value=>({...value,description:value.description+'（新版）'}));
 const secondDraft=await json(upgradeBase+'/draft');
 await json(upgradeBase,{method:'POST',body:{digest:secondDraft.digest}});
 const outdatedBefore=await json('/blueprint-updates');
 assert.ok(outdatedBefore.outdated.some(item=>item.sessionId===upgradeSession.id&&item.current===upgradeSetup.version&&item.latest===nextVersion),'發布新版後，落後的專案應出現在 /blueprint-updates');
 assert.ok(!outdatedBefore.outdated.some(item=>item.sessionId===managed.id&&item.latest!==undefined&&item.templateId!==blueprintTemplate.id),'其他範本的專案不受影響');
 const upgradePreview=await json(upgradeProject+'/upgrade',{method:'POST',body:{version:nextVersion}});
 const changed=upgradePreview.report.files.map(file=>file.path);
 for(const path of ['.studio/conventions.json','.studio/recipes/ui-component/recipe.json','.studio/lock.json','AGENTS.md'])assert.ok(changed.includes(path),`升級預覽應包含 ${path}：${JSON.stringify(changed)}`);
 assert.equal(upgradePreview.report.applied,false);
 assert.equal((await request(upgradeProject+'/upgrade',{method:'POST',body:{version:nextVersion,digest:'0'.repeat(64)}})).status,409);
 const upgradeApplied=await json(upgradeProject+'/upgrade',{method:'POST',body:{version:nextVersion,digest:upgradePreview.digest}});
 assert.equal(upgradeApplied.report.applied,true);
 assert.equal(upgradeApplied.report.check.ok,true);
 assert.equal((await json(`/sessions/${upgradeSession.id}`)).session.selection.blueprint.version,nextVersion);
 assert.ok(!(await json('/blueprint-updates')).outdated.some(item=>item.sessionId===upgradeSession.id),'升級後不再列為落後');
 assert.equal((await json(upgradeProject+'/audit')).ok,true);
 assert.equal((await request(upgradeProject+'/upgrade',{method:'POST',body:{version:nextVersion}})).status,400,'已是目標版本，不能再升級');
 console.log('PASS：藍圖升級預覽、過期指紋、套用、快照更新與驗收');
 const exportParent=resolve('.runtime/integration/exports-'+projectSession.id);await mkdir(exportParent,{recursive:true});
 assert.equal((await request(`/sessions/${projectSession.id}/export`,{method:'POST',body:{parent:exportParent,name:'empty-app'}})).status,400);
 const projectDir=resolve(settings.WORKSPACE_DIR,projectSession.id,'project');await mkdir(resolve(projectDir,'apps/api/src'),{recursive:true});await mkdir(resolve(projectDir,'node_modules/x'),{recursive:true});
 const bigFile=Buffer.alloc(2*1024*1024+123,7);
 await writeFile(resolve(projectDir,'AGENTS.md'),'# 新專案規範');await writeFile(resolve(projectDir,'apps/api/src/main.ts'),'// main');await writeFile(resolve(projectDir,'.env'),'SECRET=1');await writeFile(resolve(projectDir,'.env.example'),'SECRET=');await writeFile(resolve(projectDir,'node_modules/x/i.js'),'//');await writeFile(resolve(projectDir,'empty.txt'),'');await writeFile(resolve(projectDir,'big.bin'),bigFile);
 assert.equal((await request(`/sessions/${projectSession.id}/export`,{method:'POST',body:{parent:exportParent,name:'Bad Name'}})).status,400);
 const projectExport=await json(`/sessions/${projectSession.id}/export`,{method:'POST',body:{parent:exportParent,name:'new-app'}});
 assert.equal(projectExport.state,'completed');assert.equal(projectExport.files,5);
 const exportedRoot=resolve(await realpath(exportParent),'new-app');assert.equal(projectExport.root,exportedRoot);
 assert.equal(await readFile(resolve(exportedRoot,'apps/api/src/main.ts'),'utf8'),'// main');assert.equal(await readFile(resolve(exportedRoot,'empty.txt'),'utf8'),'');
 assert.ok((await readFile(resolve(exportedRoot,'big.bin'))).equals(bigFile));
 await assert.rejects(readFile(resolve(exportedRoot,'.env')));await assert.rejects(readFile(resolve(exportedRoot,'node_modules/x/i.js')));
 assert.equal((await request(`/sessions/${projectSession.id}/export`,{method:'POST',body:{parent:exportParent,name:'new-app'}})).status,400);
 assert.equal(await readFile(resolve(exportedRoot,'AGENTS.md'),'utf8'),'# 新專案規範');
 assert.equal((await request(`/sessions/${projectSession.id}/export`,{method:'POST',auth:false,body:{parent:exportParent,name:'other'}})).status,401);
 console.log('PASS：匯出只建立新資料夾、略過秘密與相依套件、大檔分段完整、不覆寫既有資料夾');
 console.log('整合驗證通過。這是可控制的限額模擬，未使用或耗盡真實訂閱額度。');



} catch(error) { console.error(error.message);console.error(output.slice(-5000));process.exitCode=1; }
finally {
 await stop(backend);await stop(runner);await stop(localHost);
 if(process.exitCode)console.error('整合驗證失敗，保留這次產生的暫存資料供檢查：.runtime/integration');
 else{await cleanupScratch();console.log('已清除這次整合驗證產生的暫存資料');}
}

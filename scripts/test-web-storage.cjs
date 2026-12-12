const {chromium}=require('playwright');
const fs=require('node:fs');
const os=require('node:os');
const http=require('node:http');
const path=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
 const root=path.resolve(__dirname,'../src'),profile=fs.mkdtempSync(path.join(os.tmpdir(),'qingyin-idb-test-'));
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
 const fresh=()=>({version:1,revision:0,settings:{goal:2000,interval:60,enabled:true,placement:'center',start:'08:00',end:'22:00',stopAtGoal:true,autoStart:false,closeAction:'tray',quickAmounts:[450,500]},goals:{[day]:2000},records:[]});
 const accounts={a:fresh(),b:fresh()};let apiFailure=false,migrationFailure=false,writes=0;
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/api/')){
   const respond=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
   if(apiFailure){respond(503,{error:'测试网络故障'});return;}
   let text='';for await(const chunk of req)text+=chunk;const body=text?JSON.parse(text):{};
   let user=req.headers.cookie?.match(/session=([ab])/ )?.[1];
   if(url.pathname==='/api/auth/login'){
    user=body.email==='a@example.test'?'a':'b';res.setHeader('Set-Cookie',`session=${user}; Path=/; HttpOnly; SameSite=Strict`);respond(200,{user:{id:user,nickname:user,email:body.email},remembered:true});return;
   }
   if(!user){respond(401,{error:'未登录'});return;}
   if(req.headers['x-qingyin-account']&&req.headers['x-qingyin-account']!==user){respond(409,{error:'登录账户已变更'});return;}
   if(url.pathname==='/api/me/account'&&body.action==='delete'){accounts[user]=fresh();res.setHeader('Set-Cookie','session=; Path=/; Max-Age=0');respond(200,{deleted:true});return;}
   if(url.pathname==='/api/auth/logout'){res.setHeader('Set-Cookie','session=; Path=/; Max-Age=0');respond(200,{ok:true});return;}
   if(url.pathname==='/api/me'){respond(200,{id:user,nickname:user,email:user+'@example.test'});return;}
   if(url.pathname==='/api/state'&&req.method==='GET'){respond(200,accounts[user]);return;}
   if(url.pathname==='/api/state'&&req.method==='PUT'){writes++;if(body.revision!==accounts[user].revision){respond(409,{error:'记录冲突'});return;}accounts[user]={...body,revision:body.revision+1};respond(200,accounts[user]);return;}
   if(url.pathname==='/api/migrations/local'){
    if(migrationFailure){respond(503,{error:'测试同步失败'});return;}
    const current=accounts[user],ids=new Set(current.records.map(r=>r.id)),missing=body.records.filter(r=>!ids.has(r.id));
    if(current.revision===0&&!current.records.length){current.settings=body.settings;current.goals=body.goals;}
    else for(const [d,n]of Object.entries(body.goals))if(!current.goals[d])current.goals[d]=n;
    current.records.push(...missing);current.revision++;respond(200,{data:current,imported:missing.length,skipped:body.records.length-missing.length});return;
   }
   respond(404,{error:'未知接口'});return;
  }
  const file=path.join(root,url.pathname==='/'?'index.html':url.pathname);if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 let context;const open=async()=>{context=await chromium.launchPersistentContext(profile,{channel:require('./browser-channel.cjs'),headless:true,viewport:{width:1240,height:860}});const page=await context.newPage();await page.goto(url);await page.waitForSelector('.quick-buttons');return page;};
 try{
  let page=await open();assert.equal(await page.locator('#page-title').textContent(),'今日饮水');assert.equal(await page.evaluate(async()=>(await water.getState()).account),null);
  await page.locator('[data-add="450"]').click();await page.waitForFunction(async()=>(await water.getState()).records.length===1);
  await page.evaluate(async()=>{const s=await water.getState();await water.saveSettings({...s.settings,goal:2300,quickAmounts:[300,650]});});
  await page.reload();await page.waitForSelector('[data-add="650"]');assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),1);
  await context.close();page=await open();await page.waitForSelector('[data-add="650"]');assert.equal(await page.evaluate(async()=>(await water.getState()).settings.goal),2300);
  const second=await context.newPage();await second.goto(url);await second.waitForSelector('[data-add="650"]');
  await Promise.all([page.evaluate(()=>water.add(300)),second.evaluate(()=>water.add(650))]);
  await page.reload();await page.waitForSelector('[data-add="650"]');assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),3);await second.close();
  apiFailure=true;await page.evaluate(()=>water.add(500));assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),4);apiFailure=false;assert.equal(writes,0);
  await page.evaluate(()=>water.cloud('login',{email:'a@example.test',password:'test-password'}));
  assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),0);assert.equal(await page.evaluate(async()=>(await water.getState()).localRecords),4);
  await page.locator('#web-account').click();await page.getByRole('menuitem',{name:'用户设置',exact:true}).click();assert.equal(await page.locator('#sync-now').count(),0);
  await page.locator('#web-account').click();await page.getByRole('menuitem',{name:'退出登录',exact:true}).click();await page.waitForFunction(()=>state.account===null);assert.equal(await page.evaluate(async()=>(await water.getState()).account),null);assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),4);
  await page.evaluate(()=>water.cloud('login',{email:'a@example.test',password:'test-password'}));
  await page.locator('nav [data-page="sync"]').click();await page.waitForSelector('#migrate-local');assert.equal(await page.locator('#edit-nickname').count(),0);await page.reload();await page.waitForSelector('#migrate-local');assert.equal(await page.locator('#page-title').textContent(),'数据同步');assert.match(await page.locator('#migrate-local').textContent(),/同步 4 条/);
  migrationFailure=true;await assert.rejects(page.evaluate(()=>water.cloud('sync')),/测试同步失败/);assert.equal(await page.evaluate(async()=>(await water.getState()).localRecords),4);migrationFailure=false;
  await page.evaluate(()=>water.cloud('sync'));assert.equal(accounts.a.records.length,4);assert.equal(accounts.a.settings.goal,2300);
  await page.evaluate(()=>water.cloud('sync'));assert.equal(accounts.a.records.length,4);assert.equal(await page.evaluate(async()=>(await water.getState()).localRecords),0);
  await page.evaluate(()=>water.add(700));assert.equal(accounts.a.records.length,5);
  await page.locator('nav [data-page="today"]').click();await page.evaluate(()=>water.cloud('refresh'));
  await context.addCookies([{name:'session',value:'b',url}]);
  await assert.rejects(page.evaluate(()=>water.cloud('sync')),/账户已变更/);assert.equal(accounts.b.records.length,0);
  await context.addCookies([{name:'session',value:'a',url}]);
  await assert.rejects(page.evaluate(()=>water.add(888)),/账户已变更/);assert.equal(accounts.a.records.length,5);
  await page.locator('#web-account').click();await page.getByRole('menuitem',{name:'退出登录',exact:true}).click();await page.waitForFunction(()=>state.account===null);assert.equal(await page.locator('#page-title').textContent(),'今日饮水');assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),4);
  await page.evaluate(()=>water.cloud('login',{email:'b@example.test',password:'test-password'}));assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),0);assert.equal(accounts.b.records.length,0);
  await page.evaluate(()=>water.cloud('logout'));
  await page.evaluate(()=>{const original=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(){throw new DOMException('测试存储空间不足','QuotaExceededError');};window.restorePut=()=>{IDBObjectStore.prototype.put=original;};});
  await assert.rejects(page.evaluate(()=>water.add(900)));assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),4);await page.evaluate(()=>restorePut());
  await page.reload();await page.waitForSelector('[data-add="650"]');assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),4);
  await page.locator('nav [data-page="settings"]').click();const chooser=page.waitForEvent('filechooser');await page.locator('#import').click();
  const file=await chooser;const duplicate={...accounts.a,records:accounts.a.records.slice(0,4)};
  await file.setFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(duplicate))});await page.waitForTimeout(200);assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),4);
  await page.evaluate(()=>water.cloud('login',{email:'a@example.test',password:'test-password'}));await page.evaluate(()=>water.cloud('account_action',{action:'delete',confirmation:'注销'}));assert.equal(await page.evaluate(async()=>(await water.getState()).account),null);assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),0);await page.reload();await page.locator('#content[data-page]').waitFor();assert.equal(await page.evaluate(async()=>(await water.getState()).records.length),0);
  console.log('网页真实 IndexedDB 验证通过：免登录首页、刷新与重开浏览器、并发标签页、断网记录、登录隔离、同步失败保留、同步去重、退出恢复、存储失败回滚和本地备份导入。');
 }finally{await context?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});

const {chromium}=require('playwright');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const root=path.resolve(__dirname,'../src');
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname.startsWith('/api/')){res.writeHead(401,{'Content-Type':'application/json'});return res.end('{"error":"未登录"}');}
  const file=path.join(root,pathname==='/'?'index.html':pathname);
  if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.png')?'image/png':'text/html');res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const context=await browser.newContext(),errors=[];
  // 保留真实 Service Worker 和 IndexedDB，只拦截权限询问及系统弹窗，避免打扰测试电脑。
  await context.addInitScript(()=>{
   window.permissionRequests=0;window.notifications=[];
   Object.defineProperty(Notification,'permission',{get:()=>localStorage.getItem('test-notify-permission')||'default'});
   Notification.requestPermission=async()=>{window.permissionRequests++;localStorage.setItem('test-notify-permission','granted');return 'granted';};
   ServiceWorkerRegistration.prototype.showNotification=async function(title,options){window.notifications.push({title,options});};
   ServiceWorkerRegistration.prototype.getNotifications=async()=>[];
  });
  const url='http://127.0.0.1:'+server.address().port;
  const open=async()=>{const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(url);await page.locator('.quick-buttons').waitFor();return page;};
  const page=await open();assert.equal(await page.evaluate(()=>permissionRequests),0);
  await page.locator('nav [data-page=settings]').click();assert.equal(await page.locator('#placement').count(),0);
  await page.evaluate(async()=>{const s=await water.getState();await water.saveSettings({...s.settings,start:'00:00',end:'00:00',interval:1,placement:'corner'});render();});
  await page.locator('#web-notification-toggle').click();await page.locator('#web-notification-test').waitFor();
  assert.equal(await page.evaluate(()=>permissionRequests),1);
  assert.equal(await page.evaluate(async()=>Boolean((await navigator.serviceWorker.ready).active)),true);
  await page.locator('#web-notification-test').click();await page.waitForFunction(()=>notifications.length===1);
  assert.equal(await page.evaluate(()=>notifications[0].options.silent),true);
  await page.locator('#web-notification-test').click();await page.waitForFunction(()=>notifications.length===2);
  await page.locator('#web-notification-test').click();await page.waitForFunction(()=>notifications.length===3);
  const options=await page.evaluate(()=>notifications.map(n=>n.options));
  assert.equal(new Set(options.map(n=>n.tag)).size,3);
  assert.ok(options.every(n=>n.requireInteraction&&n.silent&&n.actions.some(a=>a.action==='dismiss')));
  // 关闭按钮只关闭通知，不抢占当前页面焦点。
  const handlers={},vm=require('node:vm');let closed=0,focused=0;
  vm.runInNewContext(fs.readFileSync(path.join(root,'notification-sw.js'),'utf8'),{self:{addEventListener:(name,handler)=>handlers[name]=handler,clients:{matchAll:async()=>{focused++;return [];}}}});
  handlers.notificationclick({action:'dismiss',notification:{close:()=>closed++},waitUntil:()=>{throw Error('关闭通知不应打开页面');}});
  assert.equal(closed,1);assert.equal(focused,0);
  // 提醒设置在网页中保存时不能改掉桌面端的弹窗位置。
  await page.locator('input[name=goal]').fill('2500');await page.locator('input[name=goal]').blur();
  await page.waitForFunction(async()=>(await water.getState()).settings.goal===2500);
  assert.equal(await page.evaluate(async()=>(await water.getState()).settings.placement),'corner');
  const second=await open();
  await Promise.all([page,second].map(p=>p.waitForFunction(()=>!webNotifications.busy&&webNotifications.due>0)));
  await page.evaluate(async()=>{const db=await reminderDatabase();await new Promise(resolve=>{const tx=db.transaction('schedule','readwrite'),store=tx.objectStore('schedule'),r=store.get('current');r.onsuccess=()=>store.put({...r.result,due:Date.now()-3600000},'current');tx.oncomplete=resolve;});notifications.length=0;});
  await second.evaluate(()=>notifications.length=0);
  await Promise.all([page,second].map(p=>p.evaluate(()=>tickBrowserReminder())));
  const counts=await Promise.all([page,second].map(p=>p.evaluate(()=>notifications.length)));
  assert.equal(counts.reduce((a,b)=>a+b,0),1,'多个标签页恢复后只发送一次提醒');
  await Promise.all([page,second].map(p=>p.evaluate(()=>tickBrowserReminder())));
  assert.equal((await Promise.all([page,second].map(p=>p.evaluate(()=>notifications.length)))).reduce((a,b)=>a+b,0),1);
  const plans=await page.evaluate(()=>{
   const now=new Date(2026,11,10,12).getTime(),day=key(new Date(now)),data={settings:{goal:2000,interval:60,start:'08:00',end:'22:00',enabled:true,stopAtGoal:true},records:[],goals:{[day]:2500}};
   const plan=()=>browserReminderPlan(data,now),values=[plan().eligible];
   data.settings.enabled=false;values.push(plan().eligible);data.settings.enabled=true;
   data.settings.start='22:00';data.settings.end='08:00';values.push(plan().eligible);
   values.push(browserReminderPlan(data,new Date(2026,11,10,23).getTime()).eligible);
   data.settings.start='00:00';data.settings.end='00:00';values.push(plan().eligible);
   data.records=[{day,amount:2500}];values.push(plan().met,plan().eligible);
   data.settings.stopAtGoal=false;values.push(plan().eligible);return values;
  });
  assert.deepEqual(plans,[true,false,false,true,true,true,false,true]);
  await page.locator('#web-notification-toggle').click();await page.locator('#web-notification-toggle').filter({hasText:'开启通知'}).waitFor();
  assert.equal(await page.locator('#web-notification-test').count(),0);
  const previous=await page.evaluate(()=>notifications.length);await page.evaluate(()=>showBrowserNotification());assert.equal(await page.evaluate(()=>notifications.length),previous);
  await page.evaluate(()=>{localStorage.setItem('test-notify-permission','denied');render();});
  await page.locator('#web-notification-toggle').click();await page.getByText('请在浏览器地址栏的网站设置中允许通知',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>permissionRequests),1);
  await page.evaluate(()=>navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{data:{type:'qingyin-open-today'}})));
  await page.locator('.quick-buttons').waitFor();assert.match(page.url(),/page=today/);
  await page.reload();await page.locator('.quick-buttons').waitFor();assert.equal(await page.evaluate(()=>browserNotificationsEnabled()),false);
  assert.deepEqual(errors,[]);
  console.log('网页通知检查通过：真实 Service Worker、手动权限授权、静音通知、跨标签页去重、恢复后不积压、时段/达标暂停、关闭与拒绝权限、点击通知返回今日饮水。');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});

const {chromium}=require('playwright');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const root=require('./client.cjs').client('web');
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname.startsWith('/api/')){res.writeHead(401,{'Content-Type':'application/json'});return res.end('{"error":"未登录"}');}
  const file=path.join(root,pathname==='/'?'index.html':pathname);
  if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.png')?'image/png':'text/html');res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:require('./browser-channel.cjs'),headless:true});
 try{
  const context=await browser.newContext(),errors=[];
  // 保留真实 Service Worker 和 IndexedDB，只拦截权限询问及系统弹窗，避免打扰测试电脑。
  await context.addInitScript(()=>{
   window.permissionRequests=0;window.notifications=[];
   Object.defineProperty(Notification,'permission',{get:()=>localStorage.getItem('test-notify-permission')||'default'});
   Notification.requestPermission=async()=>{window.permissionRequests++;localStorage.setItem('test-notify-permission','granted');return 'granted';};
   // 用共享存储模拟系统通知中心，发送次数单独统计，避免静默替换掩盖重复发送。
   const active=()=>JSON.parse(localStorage.getItem('test-active-notifications')||'[]');
   const save=list=>localStorage.setItem('test-active-notifications',JSON.stringify(list));
   ServiceWorkerRegistration.prototype.showNotification=async function(title,options){
    window.notifications.push({title,options});
    save([...active().filter(n=>n.tag!==options.tag),{title,...options}]);
   };
   ServiceWorkerRegistration.prototype.getNotifications=async()=>active().map(n=>({...n,close:()=>save(active().filter(item=>item.tag!==n.tag))}));
  });
  const url='http://127.0.0.1:'+server.address().port;
  const open=async()=>{const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(url);await page.locator('.quick-buttons').waitFor();return page;};
  const page=await open();assert.equal(await page.evaluate(()=>permissionRequests),0);
  await page.locator('nav [data-page=settings]').click();assert.equal(await page.locator('#placement').count(),0);
  assert.equal(await page.locator('#web-notification-test').isVisible(),true);
  await page.evaluate(async()=>{const s=await water.getState();await water.saveSettings({...s.settings,start:'00:00',end:'00:00',interval:1,placement:'corner',quickAmounts:[320,650]});render();});
  await page.locator('#web-notification-toggle').click();await page.locator('#web-notification-toggle').filter({hasText:'关闭通知'}).waitFor();
  assert.equal(await page.evaluate(()=>permissionRequests),1);
  assert.equal(await page.evaluate(async()=>Boolean((await navigator.serviceWorker.ready).active)),true);
  await page.locator('#web-notification-test').click();await page.waitForFunction(()=>notifications.length===1);
  assert.equal(await page.evaluate(()=>notifications[0].options.silent),true);
  await page.evaluate(()=>showBrowserNotification(true));
  const active=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('test-active-notifications')));
  assert.equal((await active()).length,1,'主动重测只保留一条测试通知');
  const dismiss=()=>page.evaluate(async()=>{for(const n of await (await navigator.serviceWorker.ready).getNotifications())n.close();});
  await page.evaluate(()=>showBrowserNotification());
  assert.equal(await page.evaluate(()=>notifications.length),3,'测试通知未关闭也不影响正式提醒');
  const [reminder]=await active();
  assert.ok(reminder.requireInteraction&&reminder.renotify&&!reminder.data.test);
  assert.match(await page.evaluate(()=>browserReminderText()),/^该喝水了 · 下次提醒/);
  const worker=context.serviceWorkers()[0];
  // 通过真实通知服务向页面发消息，模拟关闭后系统通知列表尚未更新。
  const closeEvent=(data,type='notificationclose')=>worker.evaluate(async({data,type})=>{
   const event=new Event(type),tasks=[];
   Object.assign(event,{notification:{data,close(){}},action:'dismiss',waitUntil:task=>tasks.push(task)});
   self.dispatchEvent(event);
   await Promise.all(tasks);
  },{data,type});
  await closeEvent(reminder.data);
  await page.waitForFunction(()=>browserReminderText().startsWith('下次提醒'));
  assert.equal(await page.evaluate(()=>state.records.length),0,'关闭通知不会新增记录');
  await page.evaluate(()=>showBrowserNotification());
  const [nextReminder]=await active();
  assert.notEqual(nextReminder.data.id,reminder.data.id,'滞留的已关闭通知不能阻止下一次提醒');
  await closeEvent(reminder.data);
  assert.match(await page.evaluate(()=>browserReminderText()),/^该喝水了/,'迟到的关闭消息不影响新提醒');
  await closeEvent(nextReminder.data,'notificationclick');
  await page.waitForFunction(()=>browserReminderText().startsWith('下次提醒'));
  await dismiss();
  const options=await page.evaluate(()=>notifications.map(n=>n.options));
  assert.equal(new Set(options.map(n=>n.tag)).size,1);
  assert.notEqual(options[0].data.id,options[1].data.id);
  assert.ok(options.every(n=>n.silent&&n.actions.length===2&&n.actions[0].title==='喝了 320 ml'&&n.actions[1].title==='喝了 650 ml'));
  await worker.evaluate(async data=>{await Promise.all([recordNotificationWater(data,0),recordNotificationWater(data,1)]);},options[0].data);
  await page.waitForFunction(async()=>(await water.getState()).records.length===1);
  await context.setOffline(true);
  await worker.evaluate(data=>recordNotificationWater(data,1),options[1].data);
  await context.setOffline(false);
  await page.waitForFunction(async()=>(await water.getState()).records.length===2);
  assert.equal(await page.evaluate(async()=>(await water.getState()).records.at(-1).amount),650);
  const cloudChecks=await worker.evaluate(async()=>{
   const original=fetch;let user=7,writes=0,conflict=true,draft={records:[],revision:0};
   self.fetch=async(url,options)=>{
    if(url.endsWith('/me'))return new Response(JSON.stringify({id:user}));
    if(options.method==='PUT'){writes++;if(conflict){conflict=false;return new Response('{}',{status:409});}if(options.headers['X-Qingyin-Account']!=='7')throw Error('缺少账户保护');draft=JSON.parse(options.body);return new Response(JSON.stringify(draft));}
    return new Response(JSON.stringify(draft));
   };
   try{
    const data={source:'qingyin-water-reminder',id:'cloud-notification',quickAmounts:[320,650],accountId:7};
    await recordNotificationWater(data,0);await recordNotificationWater(data,0);
    const result=[writes,draft.records.length,draft.records[0].amount];user=8;
    try{await recordNotificationWater({...data,id:'different-account'},1);result.push(false);}catch{result.push(true);}
    self.fetch=async()=>new Response('{}',{status:401});
    try{await recordNotificationWater({...data,id:'expired'},1);result.push(false);}catch{result.push(true);}
    return result;
   }finally{self.fetch=original;}
  });
  assert.deepEqual(cloudChecks,[2,1,320,true,true]);
  // 兼容旧通知的关闭按钮，只关闭通知，不抢占当前页面焦点。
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
  const expire=()=>page.evaluate(async()=>{const db=await reminderDatabase();await new Promise(resolve=>{const tx=db.transaction('schedule','readwrite'),store=tx.objectStore('schedule'),r=store.get('current');r.onsuccess=()=>store.put({...r.result,due:Date.now()-3600000},'current');tx.oncomplete=resolve;});});
  await page.evaluate(()=>notifications.length=0);
  await second.evaluate(()=>notifications.length=0);
  const tick=()=>Promise.all([page,second].map(p=>p.evaluate(()=>tickBrowserReminder())));
  const sent=async()=>(await Promise.all([page,second].map(p=>p.evaluate(()=>notifications.length)))).reduce((a,b)=>a+b,0);
  await expire();await tick();
  assert.equal(await sent(),1,'多个标签页恢复后只发送一次提醒');
  for(const tab of [page,second]){
   assert.match(await tab.evaluate(()=>{
    const now=Date.now;
    try{Date.now=()=>now()+9000;return browserReminderText();}finally{Date.now=now;}
   }),/^下次提醒/,'未收到关闭事件时提示也会自动消失');
  }
  // 刷新后仍有旧通知，测试通知关闭后再连续到期，逐轮核对发送次数和通知编号。
  const first=(await active())[0];
  const due=await second.evaluate(()=>webNotifications.due);
  await second.reload();await second.locator('.quick-buttons').waitFor();
  await second.waitForFunction(()=>!webNotifications.busy&&webNotifications.due>0);
  assert.equal(await second.evaluate(()=>webNotifications.due),due,'刷新不重置计划');
  await page.evaluate(()=>notifications.length=0);
  await expire();await tick();
  assert.equal(await sent(),1,'刷新后的首次到期只发送一次');
  assert.notEqual((await active())[0].data.id,first.data.id,'旧通知不能拦截刷新后的首次提醒');
  await page.locator('#web-notification-test').click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('test-active-notifications'))[0]?.data.test);
  await dismiss();
  await Promise.all([page,second].map(p=>p.evaluate(()=>notifications.length=0)));
  const ids=new Set();
  for(let round=1;round<=3;round++){
   await expire();await tick();await tick();
   const list=await active();
   assert.equal(await sent(),round,'多个标签页每轮只发送一次');
   assert.equal(list.length,1,'每轮替换上一条，通知中心不堆积');
   assert.ok(list[0].renotify&&!list[0].data.test);
   ids.add(list[0].data.id);
  }
  assert.equal(ids.size,3,'连续三轮都发出新的正式提醒');
  await Promise.all([page,second].map(p=>p.evaluate(()=>notifications.length=0)));
  const [pending]=await active();
  await closeEvent(pending.data);
  await Promise.all([page,second].map(p=>p.waitForFunction(()=>browserReminderText().startsWith('下次提醒'))));
  await second.locator('#reminder-status').filter({hasText:/^下次提醒/}).waitFor();
  await tick();
  assert.equal(await sent(),0,'关闭后不补发');
  await expire();await tick();
  assert.equal(await sent(),1,'下一轮到期后恢复提醒');
  await page.evaluate(()=>water.add(50));
  await second.waitForFunction(()=>state.records.length===3);
  await tick();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('test-active-notifications')).length===0);
  await expire();await tick();
  assert.equal(await sent(),2,'网页记水后旧通知不再阻止下一轮');
  await page.evaluate(()=>localStorage.setItem('test-active-notifications',JSON.stringify([{title:'轻饮 · 测试通知',tag:'qingyin-water-reminder'}])));
  await expire();await tick();
  assert.equal(await sent(),3,'旧版测试通知不阻止定时提醒');
  await page.evaluate(()=>localStorage.setItem('test-active-notifications',JSON.stringify([{tag:'qingyin-water-reminder',timestamp:Date.now()-86400000}])));
  await expire();await tick();
  assert.equal(await sent(),4,'昨日通知不阻止今天的提醒');
  await page.evaluate(()=>localStorage.setItem('test-active-notifications',JSON.stringify([{tag:'qingyin-water-reminder-old-id'}])));
  await expire();await tick();
  assert.equal(await sent(),5,'旧版提醒未关闭时正常发送');
  assert.deepEqual((await active()).map(n=>n.tag),['qingyin-water-reminder'],'旧版独立标签已清理');
  await page.evaluate(()=>localStorage.setItem('test-active-notifications',JSON.stringify([{tag:'qingyin-record-error-id',data:{source:'qingyin-water-reminder'}}])));
  await expire();await tick();
  assert.equal(await sent(),6,'记录失败提示不阻止后续喝水提醒');
  await page.evaluate(async()=>{
   const registration=await notificationRegistration();
   registration.getNotifications=async()=>{throw Error('读取失败')};
   try{await showBrowserNotification();}finally{delete registration.getNotifications;}
  });
  assert.equal(await sent(),7,'读取通知失败仍可发送');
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
  assert.equal(await page.locator('#web-notification-test').isVisible(),true);
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('test-active-notifications'))),[]);
  const previous=await page.evaluate(()=>notifications.length);await page.evaluate(()=>showBrowserNotification());assert.equal(await page.evaluate(()=>notifications.length),previous);
  await page.locator('#web-notification-test').click();await page.waitForFunction(n=>notifications.length===n+1,previous);
  assert.equal(await page.evaluate(()=>browserNotificationsEnabled()),false,'单次测试不会开启定时通知');
  await page.evaluate(()=>{localStorage.setItem('test-notify-permission','denied');render();});
  assert.equal(await page.locator('#web-notification-test').isVisible(),true);
  await page.locator('#web-notification-toggle').click();await page.getByText('请在浏览器地址栏的网站设置中允许通知',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>permissionRequests),1);
  await page.evaluate(()=>navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{data:{type:'qingyin-open-today'}})));
  await page.locator('.quick-buttons').waitFor();assert.match(page.url(),/page=today/);
  await page.reload();await page.locator('.quick-buttons').waitFor();assert.equal(await page.evaluate(()=>browserNotificationsEnabled()),false);
  assert.deepEqual(errors,[]);
  console.log('网页通知检查通过：真实 Service Worker、手动权限授权、静音通知、跨标签页去重、恢复后不积压、时段/达标暂停、关闭与拒绝权限、点击通知返回今日饮水。');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});

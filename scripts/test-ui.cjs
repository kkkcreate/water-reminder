const {chromium}=require('playwright');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
 const root=path.resolve(__dirname,'../src'),out=path.resolve(__dirname,'../dist/ui-review');fs.mkdirSync(out,{recursive:true});
 const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://localhost').pathname;const file=path.join(root,name==='/'?'index.html':name);if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1240,height:860}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/js/web-bridge.js',route=>route.fulfill({contentType:'text/javascript',body:`
   const fixture={version:1,revision:0,settings:{goal:2000,interval:60,enabled:true,placement:'center',start:'00:00',end:'00:00',stopAtGoal:true,autoStart:false,closeAction:'tray',quickAmounts:[450,500]},goals:{'2020-01-01':2000},records:[],account:{user:{id:1,nickname:'测试用户',email:'test@example.test',avatar:''},server:'https://qingyin.antfe.com'},localRecords:2,runtime:{packaged:true,active:true,blocked:false,met:false,due:Date.now()+3725000}};
   window.fixture=fixture;window.saved=[];window.ballEnabled=false;window.ballFail=false;window.ballAmount=200;const listeners=[];
   const snap=()=>structuredClone(fixture);
   window.water={desktop:true,floatingBallAmount:async()=>window.ballAmount,setFloatingBallAmount:async amount=>{if(window.ballFail)throw Error("模拟保存失败");window.ballAmount=amount;},floatingBallStatus:async()=>window.ballEnabled,setFloatingBall:async enabled=>{if(window.ballFail)throw Error("模拟保存失败");window.ballEnabled=enabled;},updateStatus:async()=>({currentVersion:"3.4.1",automatic:false}),onUpdateProgress:async()=>()=>{},setAutomaticUpdates:async enabled=>enabled,getState:async()=>snap(),subscribe:fn=>listeners.push(fn),saveSettings:async value=>{await new Promise(r=>setTimeout(r,70));fixture.settings=structuredClone(value);window.saved.push(value);return snap();},add:async n=>{fixture.records.push({id:crypto.randomUUID(),day:new Date().toLocaleDateString('sv-SE'),amount:n,at:new Date().toISOString()});return snap();},remove:async id=>{fixture.records=fixture.records.filter(r=>r.id!==id);return snap();},preview:async()=>{},export:async()=>true,import:async()=>false,cloud:async(action,value)=>{if(action==='migration_preview')return snap();if(action==='migrate_local'){fixture.localRecords=0;return {imported:2};}if(action==='avatar'){fixture.account.user.avatar=value.image;return snap();}if(action==='leaderboard')return {total:2,page:1,pageSize:50,items:[{rank:1,userId:1,nickname:'测试用户',amount:1500,avatar:fixture.account.user.avatar},{rank:2,userId:2,nickname:'另一位用户',amount:450}]};return snap();}};
  `}));
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('[data-add="450"]');
  for(const [seconds,expected] of [[3725,'1小时02分05秒'],[3600,'1小时00分00秒'],[3599,'59分59秒'],[125,'2分05秒'],[60,'1分00秒'],[59,'59秒'],[45,'45秒'],[0,'0秒']]){const text=await page.evaluate(seconds=>{state.runtime.due=Date.now()+seconds*1000;return reminderText();},seconds);assert.equal(text,'下次提醒 '+expected);}
  assert.deepEqual(await page.evaluate(()=>[volume(0),volume(999),volume(1000),volume(1500)]),['0 ml','999 ml','1 L','1.5 L']);
  await page.evaluate(()=>{state.runtime.due=Date.now()+3725000;document.getElementById('reminder-status').textContent=reminderText();});
  await page.screenshot({path:path.join(out,'today.png'),fullPage:true});
  await page.locator('nav [data-page=settings]').click();assert.equal(await page.getByText('保存设置',{exact:true}).count(),0);
  const ballToggle=page.locator('[data-floating-ball]');
  await ballToggle.check();await page.waitForFunction(()=>window.ballEnabled);
  await page.locator('nav [data-page=today]').click();await page.locator('nav [data-page=settings]').click();
  await page.waitForFunction(()=>document.querySelector('[data-floating-ball]').checked);
  await page.evaluate(()=>{window.ballFail=true;});await ballToggle.click();
  await page.waitForFunction(()=>document.querySelector('[data-floating-ball]').checked);
  await page.evaluate(()=>{window.ballFail=false;});await ballToggle.uncheck();await page.waitForFunction(()=>!window.ballEnabled);
  const amountField=page.locator('[data-floating-ball-amount]');
  await amountField.fill('350');await amountField.dispatchEvent('change');await page.waitForFunction(()=>window.ballAmount===350);
  await page.locator('nav [data-page=today]').click();await page.locator('nav [data-page=settings]').click();
  await page.waitForFunction(()=>document.querySelector('[data-floating-ball-amount]').value==='350');
  await amountField.fill('0');await amountField.dispatchEvent('change');assert.equal(await page.evaluate(()=>window.ballAmount),350);
  await page.evaluate(()=>window.ballFail=true);await amountField.fill('600');await amountField.dispatchEvent('change');
  await page.waitForFunction(()=>document.querySelector('[data-floating-ball-amount]').value==='350'&&!document.querySelector('[data-floating-ball-amount]').disabled);
  await page.evaluate(()=>window.ballFail=false);
  assert.equal(await page.evaluate(()=>window.saved.length),0);
  await page.locator('[name=quick0]').fill('300');await page.locator('[name=quick0]').dispatchEvent('change');
  await page.locator('[name=quick1]').fill('650');await page.locator('[name=quick1]').dispatchEvent('change');
  await page.locator('[name=closeAction]').selectOption('exit');
  await page.waitForFunction(()=>fixture.settings.closeAction==='exit'&&fixture.settings.quickAmounts[1]===650);
  assert.deepEqual(await page.evaluate(()=>fixture.settings.quickAmounts),[300,650]);
  await page.screenshot({path:path.join(out,'settings.png'),fullPage:true});
  await page.locator('nav [data-page=today]').click();await page.locator('[data-add="650"]').click();assert.equal(await page.evaluate(()=>fixture.records.at(-1).amount),650);
  await page.locator('nav [data-page=account]').click();await page.waitForSelector('#migrate-local');assert.match(await page.locator('#migrate-local').textContent(),/2 条/);
  await page.locator('#migrate-local').click();await page.waitForFunction(()=>fixture.localRecords===0);await page.waitForTimeout(100);assert.equal(await page.locator('#migrate-local').count(),0);
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=64;c.height=64;const x=c.getContext('2d');x.fillStyle='#247968';x.fillRect(0,0,64,64);return c.toDataURL().split(',')[1];});
  await page.locator('#avatar-file').setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});await page.waitForSelector('img.avatar');
  assert.equal(await page.getByText('https://qingyin.antfe.com',{exact:true}).count(),0);
  await page.screenshot({path:path.join(out,'account.png'),fullPage:true});
  await page.locator('nav [data-page=leaderboard]').click();await page.waitForSelector('.ranking-table');assert.match(await page.locator('.ranking-table').textContent(),/1.5 L/);assert.match(await page.locator('.ranking-table').textContent(),/450 ml/);assert.equal(await page.locator('.ranking-table img.avatar').count(),1);
  await page.screenshot({path:path.join(out,'ranking.png'),fullPage:true});
  for(const name of ['calendar','stats']){await page.locator('nav [data-page='+name+']').click();assert.ok(await page.locator('#content').textContent());}
  assert.deepEqual(errors,[]);console.log('界面验证通过：倒计时边界、连续自动保存、快捷记录、待迁移记录归零、头像上传与排行榜单位。');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});

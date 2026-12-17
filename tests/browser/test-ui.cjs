const {chromium}=require('playwright');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const assert=require('node:assert/strict');
async function checkRankingLoading(page,out){
 const result=page.locator('#ranking-result'),refresh=page.locator('#ranking-refresh');
 const skeleton=result.locator('table[aria-hidden=true]');
 await page.evaluate(()=>{
  const cloud=window.water.cloud;
  window.pendingRanks=[];
  window.water.cloud=(action,value)=>action!=='leaderboard'?cloud(action,value):new Promise((resolve,reject)=>{
   pendingRanks.push({finish:()=>resolve({page:value.page,pageSize:1,total:2,items:[{rank:value.page,nickname:value.period,amount:500}]}),fail:()=>reject(Error('网络超时'))});
  });
 });
 await page.locator('[data-ranking=week]').click();
 await skeleton.waitFor();
 assert.equal(await result.getAttribute('aria-busy'),'true');
 assert.ok(await refresh.isDisabled());
 await page.screenshot({path:path.join(out,'ranking-loading.png'),style:'#toast{visibility:hidden}'});
 const viewport=page.viewportSize();
 await page.setViewportSize({width:320,height:720});
 assert.ok(await skeleton.evaluate(el=>el.parentElement.scrollWidth<=el.parentElement.clientWidth),'窄屏骨架不应横向溢出');
 await page.setViewportSize(viewport);
 await page.emulateMedia({reducedMotion:'reduce'});
 assert.equal(await skeleton.locator('tbody').evaluate(el=>getComputedStyle(el).animationName),'none');
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.locator('[data-ranking=month]').click();
 await page.evaluate(()=>pendingRanks[0].finish());
 await skeleton.waitFor();
 assert.equal(await result.getAttribute('aria-busy'),'true','迟到的响应不能结束新榜单的加载');
 await page.evaluate(()=>pendingRanks[1].finish());
 await result.getByText('month').waitFor();
 await refresh.click();
 await page.getByText('刷新中…',{exact:true}).waitFor();
 assert.ok(await result.getByText('month').isVisible());
 assert.ok(await page.locator('#ranking-next').isDisabled());
 await page.evaluate(()=>pendingRanks[2].fail());
 await page.locator('#toast').filter({hasText:'已保留原榜单'}).waitFor();
 await page.locator('#ranking-next').click();
 await skeleton.waitFor();
 await page.evaluate(()=>pendingRanks[3].fail());
 await page.locator('#ranking-retry').click();
 await page.evaluate(()=>pendingRanks[4].finish());
 await result.getByText('2 / 2').waitFor();
 assert.equal(await result.getAttribute('aria-busy'),'false');
 assert.ok(await refresh.isEnabled());
 await refresh.click();
 await page.locator('nav [data-page=today]').click();
 await page.evaluate(()=>pendingRanks[5].fail());
 assert.equal(await result.count(),0);
}
async function checkRecordControls(page,touch){
 await page.locator('[data-add="450"]').click();
 await page.locator('[data-add="500"]').click();
 const rows=page.locator('.record'),buttons=rows.locator('[data-remove]');
 const visibility=()=>buttons.evaluateAll(items=>items.map(el=>{
  const style=getComputedStyle(el);
  return [style.opacity,style.pointerEvents];
 }));
 const hidden=['0','none'],shown=['1','auto'];
 for(const view of ['today','calendar']){
  await page.locator('nav [data-page='+view+']').click();
  await buttons.nth(1).waitFor({state:'attached'});
  assert.deepEqual(await visibility(),[hidden,hidden],'默认隐藏删除入口，隐藏时不能点到');
  const title=rows.first().locator('strong'),amount=rows.first().locator('.record-amount');
  await title.scrollIntoViewIfNeeded();
  const before=await title.boundingBox();
  if(touch)await title.tap();else await title.hover();
  assert.deepEqual(await visibility(),[shown,hidden],'仅显示当前记录的删除按钮');
  assert.deepEqual(await title.boundingBox(),before);
  assert.ok(await buttons.first().evaluate(el=>el.offsetWidth===el.offsetHeight&&getComputedStyle(el).borderRadius==='50%'));
  assert.equal(await title.evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);return range.getClientRects().length;}),1);
  assert.ok((await amount.boundingBox()).y>=before.y+before.height,'饮水量应在标题下方');
  if(touch)await page.locator('#page-title').tap();else await page.mouse.move(0,0);
  assert.deepEqual(await visibility(),[hidden,hidden]);
  if(!touch){
   await buttons.first().focus();await page.keyboard.press('Tab');
   assert.deepEqual(await visibility(),[hidden,shown],'键盘聚焦时显示删除入口');
   await page.keyboard.press('Tab');
  }
 }
 async function deleteFirst(){
  if(touch){await rows.first().locator('strong').tap();await buttons.first().tap();}
  else{await rows.first().hover();await buttons.first().click();}
 }
 await deleteFirst();
 await page.waitForFunction(()=>fixture.records.length===1);
 assert.equal(await page.evaluate(()=>fixture.records[0].amount),450);
 await page.locator('nav [data-page=today]').click();
 await deleteFirst();
 await page.waitForFunction(()=>fixture.records.length===0);
}
(async()=>{
 const root=require('./client.cjs').client('desktop'),out=path.resolve(__dirname,'../../dist/ui-review');fs.mkdirSync(out,{recursive:true});
 const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://localhost').pathname;const file=path.join(root,name==='/'?'index.html':name);if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.webp')?'image/webp':file.endsWith('.mp3')?'audio/mpeg':'text/html');res.end(fs.readFileSync(file));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:require('./browser-channel.cjs'),headless:true,args:['--mute-audio']});
 try{
  const page=await browser.newPage({viewport:{width:1240,height:860}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const mockBridge=route=>route.fulfill({contentType:'text/javascript',body:`
   const fixture={version:1,revision:0,settings:{goal:2000,interval:60,enabled:true,placement:'center',start:'00:00',end:'00:00',stopAtGoal:true,autoStart:false,closeAction:'tray',quickAmounts:[450,500]},goals:{'2020-01-01':2000},records:[],account:{user:{id:1,nickname:'测试用户',email:'test@example.test',avatar:''},server:'https://qingyin.antfe.com'},localRecords:2,runtime:{packaged:true,active:true,blocked:false,met:false,due:Date.now()+3725000}};
   window.fixture=fixture;window.saved=[];window.ballEnabled=false;window.ballFail=false;window.ballAmount=200;const listeners=[];
   const snap=()=>structuredClone(fixture);
   window.water={desktop:true,floatingBallAmount:async()=>window.ballAmount,setFloatingBallAmount:async amount=>{if(window.ballFail)throw Error("模拟保存失败");window.ballAmount=amount;},floatingBallStatus:async()=>window.ballEnabled,setFloatingBall:async enabled=>{if(window.ballFail)throw Error("模拟保存失败");window.ballEnabled=enabled;},updateStatus:async()=>({currentVersion:"3.4.1",automatic:false}),onUpdateProgress:async()=>()=>{},setAutomaticUpdates:async enabled=>enabled,getState:async()=>snap(),subscribe:fn=>listeners.push(fn),saveSettings:async value=>{await new Promise(r=>setTimeout(r,70));fixture.settings=structuredClone(value);window.saved.push(value);return snap();},add:async n=>{fixture.records.push({id:crypto.randomUUID(),day:new Date().toLocaleDateString('sv-SE'),amount:n,at:new Date().toISOString()});return snap();},remove:async id=>{fixture.records=fixture.records.filter(r=>r.id!==id);return snap();},preview:async()=>{},export:async()=>true,import:async()=>false,cloud:async(action,value)=>{if(action==='migration_preview')return snap();if(action==='migrate_local'){fixture.localRecords=0;return {imported:2};}if(action==='avatar'){fixture.account.user.avatar=value.image;return snap();}if(action==='leaderboard')return {total:2,page:1,pageSize:50,items:[{rank:1,userId:1,nickname:'测试用户',amount:1500,avatar:fixture.account.user.avatar},{rank:2,userId:2,nickname:'另一位用户',amount:450}]};return snap();}};
   window.companion={character:'miaomiao',voice:false};
   window.roleSaves=window.plays=window.stops=0;
   const start=AudioBufferSourceNode.prototype.start,stop=AudioBufferSourceNode.prototype.stop;
   AudioBufferSourceNode.prototype.start=function(...args){window.plays++;return start.apply(this,args);};
   AudioBufferSourceNode.prototype.stop=function(...args){window.stops++;return stop.apply(this,args);};
   window.water.floatingBallCompanion=async()=>structuredClone(window.companion);
   window.water.setFloatingBallCompanion=async value=>{if(window.ballFail)throw Error('模拟设置保存失败');window.roleSaves++;window.companion=value;};
  `});
  await page.route('**/js/bridge.js',mockBridge);
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('[data-add="450"]');
  for(const [seconds,expected] of [[3725,'1小时02分05秒'],[3600,'1小时00分00秒'],[3599,'59分59秒'],[125,'2分05秒'],[60,'1分00秒'],[59,'59秒'],[45,'45秒'],[0,'0秒']]){const text=await page.evaluate(seconds=>{state.runtime.due=Date.now()+seconds*1000;return reminderText();},seconds);assert.equal(text,'下次提醒 '+expected);}
  assert.deepEqual(await page.evaluate(()=>[volume(0),volume(999),volume(1000),volume(1500)]),['0 ml','999 ml','1 L','1.5 L']);
  await page.evaluate(()=>{state.runtime.due=Date.now()+3725000;document.getElementById('reminder-status').textContent=reminderText();});
  await page.screenshot({path:path.join(out,'today.png'),fullPage:true});
  await checkRecordControls(page,false);
  const touch=await browser.newPage({viewport:{width:320,height:740},isMobile:true,hasTouch:true});
  await touch.route('**/js/bridge.js',mockBridge);
  await touch.goto(page.url());
  await checkRecordControls(touch,true);
  await touch.close();
  await page.locator('nav [data-page=settings]').click();assert.equal(await page.getByText('保存设置',{exact:true}).count(),0);
  const ballToggle=page.locator('[data-floating-ball]');
  const cat=page.getByRole('radio',{name:'猫娘喵喵'}),hunter=page.getByRole('radio',{name:'酷拉皮卡'});
  const random=page.getByRole('radio',{name:'每日随机'}),voice=page.getByLabel('角色日语配音');
  const kittenPlay=page.getByRole('button',{name:'试听猫娘喵喵日语配音'}),hunterPlay=page.getByRole('button',{name:'试听酷拉皮卡日语配音'});
  await page.waitForFunction(()=>document.querySelector('[data-ball-character]:checked'));
  assert.equal(await cat.isChecked(),true);
  assert.equal(await voice.count(),1);assert.equal(await voice.isChecked(),false);
  assert.deepEqual(await page.locator('.companion-sample').allTextContents(),['水来啦。一起喝吧？','慢一点。我等你。']);
  await page.locator('.companion-sprite').evaluateAll(async sprites=>{
   if(sprites.length!==2)throw Error('缺少角色图');
   for(const sprite of sprites){
    const image=new Image();image.src=getComputedStyle(sprite).backgroundImage.slice(5,-2);await image.decode();
    if(!image.src.endsWith(sprite.closest('.companion-card').dataset.role+'-sip.webp'))throw Error('角色立绘不匹配');
   }
  });
  await page.locator('companion-picker').screenshot({path:path.join(out,'companion-picker.png')});
  await hunterPlay.click();await page.waitForFunction(()=>window.plays===1);
  assert.equal(await hunterPlay.getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('[data-role=kurapika] .companion-sprite').evaluate(el=>el.getAnimations().length),1);
  await kittenPlay.click();await page.waitForFunction(()=>window.plays===2);
  assert.equal(await hunterPlay.getAttribute('aria-pressed'),'false');
  await kittenPlay.click();
  assert.deepEqual(await page.evaluate(()=>[roleSaves,plays,stops,companion,fixture.records.length]),[0,2,2,{character:'miaomiao',voice:false},0]);
  await hunter.check();assert.equal(await voice.isChecked(),false);
  await voice.check();await random.check();
  assert.deepEqual(await page.evaluate(()=>window.companion),{character:'random',voice:true});
  await kittenPlay.click();await page.waitForFunction(()=>window.plays===3);
  await page.locator('nav [data-page=today]').click();
  assert.equal(await page.evaluate(()=>window.stops),3);
  await page.locator('nav [data-page=settings]').click();
  await page.waitForFunction(()=>document.querySelector('[data-ball-character]:checked')?.value==='random');
  assert.equal(await voice.isChecked(),true);
  await page.evaluate(()=>window.ballFail=true);await cat.click();
  await page.waitForFunction(()=>document.querySelector('[data-ball-character]:checked').value==='random');
  await voice.click();assert.equal(await voice.isChecked(),true);
  await page.evaluate(()=>window.ballFail=false);
  await cat.check();assert.equal(await voice.isChecked(),true);
  await voice.uncheck();await hunter.check();assert.equal(await voice.isChecked(),false);
  await random.check();assert.equal(await voice.isChecked(),false);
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
  await page.locator('nav [data-page=sync]').click();await page.waitForSelector('#migrate-local');assert.match(await page.locator('#migrate-local').textContent(),/2 条/);
  await page.locator('#migrate-local').click();await page.waitForFunction(()=>fixture.localRecords===0);await page.waitForTimeout(100);assert.equal(await page.locator('#migrate-local').count(),0);
  assert.equal(await page.locator('#edit-nickname').count(),0);await page.locator('nav [data-page=account]').click();assert.equal(await page.locator('#sync-now').count(),0);
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=64;c.height=64;const x=c.getContext('2d');x.fillStyle='#247968';x.fillRect(0,0,64,64);return c.toDataURL().split(',')[1];});
  await page.locator('#avatar-file').setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});await page.waitForSelector('img.avatar');
  assert.equal(await page.locator('#avatar-edit-menu,#remove-avatar').count(),0);const chooser=page.waitForEvent('filechooser');await page.locator('#edit-avatar').click();await (await chooser).setFiles({name:'avatar.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});await page.locator('.profile-avatar-editor img.avatar').waitFor();
  assert.equal(await page.getByText('https://qingyin.antfe.com',{exact:true}).count(),0);
  await page.screenshot({path:path.join(out,'account.png'),fullPage:true});
  await page.locator('nav [data-page=leaderboard]').click();await page.waitForSelector('.ranking-table');assert.match(await page.locator('.ranking-table').textContent(),/1.5 L/);assert.match(await page.locator('.ranking-table').textContent(),/450 ml/);assert.equal(await page.locator('.ranking-table img.avatar').count(),1);
  await page.screenshot({path:path.join(out,'ranking.png'),fullPage:true});
  await checkRankingLoading(page,out);
  for(const name of ['calendar','stats']){await page.locator('nav [data-page='+name+']').click();assert.ok(await page.locator('#content').textContent());}
  for(const width of [1240,390,320]){
   await page.setViewportSize({width,height:844});
   const dates=()=>page.locator('.day-table time').evaluateAll(nodes=>nodes.map(node=>node.dateTime));
   const prev=page.locator('#detail-prev'),next=page.locator('#detail-next'),picker=page.locator('#detail-page');
   for(const count of [30,365,7]){
    await page.locator(`[data-period="${count}"]`).click();
    const expected=await page.evaluate(n=>days(n).map(d=>d.day).reverse(),count);
    assert.deepEqual(await dates(),expected.slice(0,10));
    assert.ok(await page.locator('.day-table').evaluate(el=>el.parentElement.scrollHeight<=el.parentElement.clientHeight),`${width}px 下每日明细不应单独上下滚动`);
    if(count===7){assert.equal(await page.locator('.detail-pagination').count(),0);continue;}
    const last=Math.ceil(count/10),metrics=await page.locator('.metric strong').allTextContents();
    assert.equal(await picker.inputValue(),'1');
    assert.equal(await picker.locator('option').count(),last);
    assert.ok(await prev.isDisabled());
    assert.ok(await page.locator('.detail-pagination').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await next.click();
    assert.deepEqual(await dates(),expected.slice(10,20));
    assert.equal(await picker.inputValue(),'2');
    await picker.selectOption(String(last));
    assert.deepEqual(await dates(),expected.slice((last-1)*10));
    assert.ok(await next.isDisabled());
    await prev.click();
    assert.deepEqual(await dates(),expected.slice((last-2)*10,(last-1)*10));
    assert.deepEqual(await page.locator('.metric strong').allTextContents(),metrics);
   }
  }
  await page.setViewportSize({width:1440,height:1100});await page.evaluate(()=>{state=structuredClone(fixture);selectedDay=key();state.records=Array.from({length:7},(_,i)=>({id:'calendar-'+i,day:key(),amount:200,at:new Date().toISOString()}));page='calendar';render();});
  assert.equal(await page.locator('.calendar-detail .record-list').evaluate(el=>el.scrollHeight<=el.clientHeight),true,'下方有空间时不能提前滚动');await page.screenshot({path:path.join(out,'calendar-records-fill.png'),fullPage:true});
  await page.evaluate(()=>{state.records=Array.from({length:40},(_,i)=>({id:'calendar-'+i,day:key(),amount:200,at:new Date().toISOString()}));render();});assert.equal(await page.locator('.calendar-detail .record-list').evaluate(el=>el.scrollHeight>el.clientHeight),true,'记录超出剩余空间时应滚动');const detail=await page.locator('.calendar-detail').boundingBox(),add=await page.locator('.calendar-detail [data-custom]').boundingBox();assert.ok(add.y+add.height<=detail.y+detail.height&&detail.y+detail.height-add.y-add.height<35,'添加记录按钮应位于卡片底部');await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('.calendar-detail .record-list').evaluate(el=>el.scrollHeight<=el.clientHeight),true,'手机布局随内容展开');await page.setViewportSize({width:1240,height:860});
  for(const amount of [0,999,1000,1250]){await page.evaluate(amount=>{state=structuredClone(fixture);state.goals={[key()]:1000};state.records=[{id:'stats-test',day:key(),amount,at:new Date().toISOString()}];page='stats';render();},amount);const expected=amount>=1000?(amount/1000)+'L':amount+'ml';assert.equal(await page.locator('.metric strong').nth(0).textContent(),expected);assert.equal(await page.locator('.metric strong').nth(1).textContent(),expected);assert.equal(await page.locator('.metric strong').nth(2).textContent(),(amount>=1000?'1':'0')+'天');}
  await require('./check-goal-line.cjs')(page);
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,'stats-inline-units-mobile.png'),fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);for(const unit of await page.locator('.metric strong small').all()){const inline=await unit.evaluate(el=>{const range=document.createRange();range.selectNode(el.parentElement.firstChild);const value=range.getBoundingClientRect(),unit=el.getBoundingClientRect();return unit.x>=value.right&&unit.top<value.bottom;});assert.equal(inline,true,'单位需要与数值同一行');}await page.setViewportSize({width:1240,height:860});await page.evaluate(()=>{state=structuredClone(fixture);render();});
  assert.equal(await page.locator('#web-account').isVisible(),true);
  await page.evaluate(()=>{water.desktop=false;page='today';render();});
  await page.locator('#web-account img').waitFor();assert.equal(await page.locator('#web-account').getAttribute('aria-label'),'测试用户的账户菜单');
  await page.locator('#web-account').focus();await page.keyboard.press('Enter');await page.locator('#account-menu').waitFor();assert.deepEqual(await page.locator('#account-menu [role=menuitem]').allTextContents(),['用户设置','退出登录']);await page.keyboard.press('ArrowDown');assert.equal(await page.evaluate(()=>document.activeElement.textContent),'退出登录');await page.keyboard.press('Escape');assert.equal(await page.locator('#account-menu').isVisible(),false);await page.locator('#web-account').click();await page.getByRole('menuitem',{name:'用户设置',exact:true}).click();assert.equal(await page.locator('#page-title').textContent(),'用户设置');
  await page.setViewportSize({width:390,height:844});await page.locator('nav [data-page=today]').click();
  const box=await page.locator('#web-account').boundingBox(),title=await page.locator('#page-title').boundingBox();assert.ok(Math.abs(box.y-title.y)<15);assert.ok(box.x>300);
  await page.screenshot({path:path.join(out,'web-header-avatar.png'),fullPage:true});
  await page.evaluate(()=>{fixture.account.user.avatar='data:image/png;base64,AAAA';state=structuredClone(fixture);render();});
  await page.locator('#web-account span.avatar').waitFor();assert.equal(await page.locator('#web-account .avatar').textContent(),'测');
  await page.evaluate(()=>{fixture.account=null;state=structuredClone(fixture);render();});await page.locator('#web-account svg').waitFor();assert.equal(await page.locator('#web-account').getAttribute('aria-label'),'访客账户菜单');
  await page.screenshot({path:path.join(out,'web-header-guest.png'),fullPage:true});
  await page.locator('#web-account').click();await page.getByRole('menuitem',{name:'登录',exact:true}).click();await page.locator('#auth-form').waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);console.log('界面验证通过，已检查饮水记录操作、每日明细分页、倒计时边界、连续自动保存、快捷记录、待迁移记录归零、头像上传与排行榜单位。');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});

const {chromium}=require('playwright');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const root=require('./client.cjs').client('desktop');
 const server=http.createServer((req,res)=>{const file=path.join(root,new URL(req.url,'http://localhost').pathname);if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const browser=await chromium.launch({channel:require('./browser-channel.cjs'),headless:true});
 try{
  const page=await browser.newPage({viewport:{width:226,height:396}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await require('./ball-summary.cjs')(page);
  await page.addInitScript(()=>{
   if(window!==top)return;
   const day=new Date().toLocaleDateString('sv-SE');
   const make=(id,amount,goal)=>({settings:{goal},goals:{[day]:goal},records:[{id:'saved',day,amount}],account:id?{user:{id}}:null});
   window.local=make(null,400,2000);window.remote=make(7,800,1000);window.fixture=structuredClone(local);window.requests=[];window.delay=0;
   window.__TAURI__={core:{invoke:async(command,args)=>{
    if(command==='set_ball_summary')return sendSummary(args.content);
    if(command==='floating_ball_dragging')return window.holdDrag===true;
    if(command==='add_floating_ball_water'){
     const origin=fixture.account?.user.id??null;requests.push(args.expectedAccount);
     await new Promise(resolve=>setTimeout(resolve,delay));
     if(origin!==(fixture.account?.user.id??null))throw Error('账户已切换');
     const target=origin?remote:local;target.records.push({id:'added',day,amount:200});fixture=structuredClone(target);publish();
    }
    return structuredClone(fixture);
   }},event:{listen:async(name,fn)=>{if(name==='dismiss-ball-summary'){window.dismissSummary=fn;return;}window.publish=()=>fn({payload:structuredClone(fixture)});}},window:{getCurrentWindow:()=>({startDragging:async()=>{}})}};
   window.switchAccount=loggedIn=>{fixture=structuredClone(loggedIn?remote:local);publish();};
  });
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto(`http://127.0.0.1:${server.address().port}/floating-ball.html`);
  await page.waitForFunction(()=>document.querySelector('#percentage').textContent==='20%');
  assert.equal(await page.locator('#water-ball').evaluate(el=>{const event=new MouseEvent('contextmenu',{bubbles:true,cancelable:true});el.dispatchEvent(event);return event.defaultPrevented;}),true,'悬浮球右键不能显示原生菜单');
  await page.locator('#water-ball').click({button:'right'});
  assert.deepEqual(await page.evaluate(()=>requests),[],'右键不能新增饮水');
  await page.emulateMedia({reducedMotion:'no-preference'});
  async function switchAndCheck(loggedIn,from,to){
   // 在同一帧读取起始状态，避免下一帧的下降动画已经改变整数百分比。
   const start=await page.evaluate(value=>{
    switchAccount(value);
    return {hidden:popup.hidden,percent:document.querySelector('#percentage').textContent};
   },loggedIn);
   assert.ok(start.hidden,'切换账户立即收起之前的饮水详情');
   assert.equal(start.percent,from+'%','目标改变不能使起始百分比跳变');
   const result=await page.evaluate(({from,to})=>new Promise(resolve=>{
    let previous=from,backwards=false,lastY,lastTime,maxSpeed=0;
    const sample=time=>{const ball=document.querySelector('#water-ball'),value=parseInt(document.querySelector('#percentage').textContent),y=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.water')).transform).m42;
     backwards ||= to>from?value<previous:value>previous;previous=value;
     if(lastTime)maxSpeed=Math.max(maxSpeed,Math.abs(y-lastY)/(time-lastTime));lastY=y;lastTime=time;publish();
     if(ball.getAttribute('aria-busy')==='false')resolve({value,backwards,maxSpeed});else requestAnimationFrame(sample);
    };requestAnimationFrame(sample);
   }),{from,to});
   assert.equal(result.value,to);assert.equal(result.backwards,false);assert.ok(result.maxSpeed<.07);
   assert.equal(await page.locator('#rain-canvas').isVisible(),false,'账户切换只改变水位，不伪装成新增饮水');
  }
  await switchAndCheck(true,20,80);
  await page.locator('#miaomiao').dblclick();
  assert.deepEqual(await page.frameLocator('#popup').locator('#drink-amount,#drink-total').allTextContents(),['上次喝了 800 ml 哦～','今日 800 ml　还差 200 ml']);
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{remote.records.push({id:'other-device',day:remote.records[0].day,amount:100});});
  await page.locator('#water-ball').dblclick();
  await page.frameLocator('#popup').getByRole('dialog').waitFor({state:'visible'});
  assert.deepEqual(await page.frameLocator('#popup').locator('#drink-amount,#drink-total').allTextContents(),['咕嘟～这次喝了 200 ml','今日 1100 ml　已达标'],'其他设备同步的水量不应算进本次饮水');
  await page.waitForFunction(()=>document.querySelector('#water-ball').getAttribute('aria-busy')==='false',{},{timeout:12000});
  assert.equal(await page.locator('#percentage').textContent(),'110%');
  assert.deepEqual(await page.evaluate(()=>({remote:remote.records.reduce((sum,r)=>sum+r.amount,0),local:local.records.reduce((sum,r)=>sum+r.amount,0),requests})),{remote:1100,local:400,requests:[7]});
  await page.locator('#miaomiao').dblclick();
  await switchAndCheck(false,110,20);
  await page.evaluate(()=>{window.delay=1200;});await page.locator('#water-ball').dblclick();
  await page.evaluate(()=>switchAccount(true));
  const initial=parseInt(await page.locator('#percentage').textContent());assert.ok(initial>=20&&initial<25);
  await page.waitForTimeout(1600);
  assert.ok(parseInt(await page.locator('#percentage').textContent())<100,'旧账户请求结束不能打断新账户的过渡');
  assert.notEqual(await page.locator('#caption').textContent(),'记录失败，请重试');
  await page.waitForFunction(()=>document.querySelector('#water-ball').getAttribute('aria-busy')==='false',{},{timeout:12000});
  assert.equal(await page.locator('#percentage').textContent(),'110%');
  assert.equal(await page.evaluate(()=>local.records.length),1,'过期操作不能写到另一个账户或本地');
  assert.deepEqual(errors,[]);
  console.log('账户悬浮球验证通过：登录与退出缓慢过渡、不同目标保持百分比连续、后台快照记账、本地隔离、过期保存不打断新账户动画。');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});

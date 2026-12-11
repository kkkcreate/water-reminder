const {chromium}=require('playwright');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
 const root=path.resolve(__dirname,'../src'),out=path.resolve(__dirname,'../dist/ui-review');
 fs.mkdirSync(out,{recursive:true});
 const server=http.createServer((req,res)=>{
  const file=path.join(root,new URL(req.url,'http://localhost').pathname);
  if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:144,height:144}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   window.fixture={settings:{goal:2000},goals:{'2020-01-01':2000},records:[]};window.drags=0;
   window.__TAURI__={core:{invoke:async()=>structuredClone(fixture)},event:{listen:async(name,fn)=>{window.publish=()=>fn({payload:structuredClone(fixture)});}},window:{getCurrentWindow:()=>({startDragging:async()=>{window.drags++;}})}};
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/floating-ball.html`);
  await page.waitForFunction(()=>document.querySelector('#percentage').textContent==='0%');
  const ball=page.locator('#water-ball');
  assert.equal(await ball.getAttribute('data-empty'),'true');
  assert.equal(await ball.evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
  const animation=await page.locator('.wave-front').evaluate(el=>({timing:getComputedStyle(el).animationTimingFunction,direction:getComputedStyle(el).animationDirection}));
  assert.deepEqual(animation,{timing:'linear',direction:'normal'});
  for(const [amount,percent] of [[500,25],[1000,50],[1999,99],[2000,100],[2500,125],[0,0]]){
   await page.evaluate(amount=>{fixture.records=[{day:new Date().toLocaleDateString('sv-SE'),amount},{day:'2000-01-01',amount:5000}];publish();},amount);
   assert.equal(await page.locator('#percentage').textContent(),`${percent}%`);
   assert.equal(await ball.getAttribute('data-full'),String(amount>=2000));
   assert.equal(await ball.getAttribute('aria-valuenow'),String(Math.min(100,percent)));
   if(amount===1000){assert.ok(Math.abs(await ball.evaluate(el=>parseFloat(el.style.getPropertyValue('--level')))-50)<0.001);}
   await page.waitForTimeout(1200);
   await page.screenshot({path:path.join(out,`floating-ball-${percent}.png`),omitBackground:true});
  }
  await page.evaluate(()=>{fixture.records=[{day:new Date().toLocaleDateString('sv-SE'),amount:1000}];fixture.goals[new Date().toLocaleDateString('sv-SE')]=1000;publish();});
  assert.equal(await page.locator('#percentage').textContent(),'100%');
  await page.mouse.move(72,72);await page.mouse.down();await page.mouse.up();
  assert.equal(await page.evaluate(()=>drags),1);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.locator('.wave-front').evaluate(el=>getComputedStyle(el).animationName),'none');
  assert.deepEqual(errors,[]);
  console.log('悬浮球验证通过：空球、球形水位、达标边界、超额、历史记录过滤、目标变更、拖拽调用、减少动态效果。');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});

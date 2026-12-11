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
  const simulation=await page.evaluate(()=>{
   let seed=42;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
   const fish=new FishMotion(random),positions=new Set(),modes=new Set();let outside=false;
   for(let i=0;i<18000;i++){fish.step(1/60,58);positions.add(Math.round(fish.x)+','+Math.round(fish.y));modes.add(fish.mode);if(Math.hypot(fish.x-62,fish.y-62)>59)outside=true;}
   const jumped=modes.has('jump'),returned=fish.nextJump!==Infinity;
   fish.step(.016,120);const emptyHidden=!fish.visible;
   fish.step(.016,58,true);const stationary=[fish.x,fish.y];fish.step(.016,58,true);
   return {varied:positions.size>150,jumped,returned,outside,emptyHidden,reduced:fish.x===stationary[0]&&fish.y===stationary[1]};
  });
  assert.deepEqual(simulation,{varied:true,jumped:true,returned:true,outside:false,emptyHidden:true,reduced:true});
  const sequence=await page.evaluate(()=>{
   let seed=25;const fish=new FishMotion(()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;}),frames=[];
   let take=-1,before;
   for(let i=0;i<20000&&frames.length<18;i++){
    const mode=fish.mode;fish.step(1/60,58);
    if(take<0&&fish.mode==='burst'&&fish.noseExited){frames.push(before);take=i;}
    if(take>=0&&(i-take)%8===0)frames.push(JSON.parse(JSON.stringify(fish)));
    before=JSON.parse(JSON.stringify(fish));
   }
   if(!frames.some(frame=>frame.mode==='dive'))throw new Error('预览必须包含重新入水');
   const canvas=document.createElement('canvas');canvas.width=6*144;canvas.height=3*166;
   const ctx=canvas.getContext('2d');ctx.fillStyle='#f4f6f8';ctx.fillRect(0,0,canvas.width,canvas.height);
   frames.forEach((frame,index)=>{ctx.save();ctx.translate((index%6)*144+10,Math.floor(index/6)*166+10);ctx.beginPath();ctx.arc(62,62,60,0,Math.PI*2);ctx.fillStyle='#e8f0ea';ctx.fill();ctx.clip();ctx.fillStyle='#78ad90';ctx.fillRect(0,58,124,70);FishMotion.prototype.draw.call(frame,ctx);ctx.restore();ctx.fillStyle='#304b38';ctx.font='12px sans-serif';ctx.fillText(frame.mode+' '+(index*8/60).toFixed(2)+'s',(index%6)*144+20,Math.floor(index/6)*166+154);});
   const detail=document.createElement('canvas');detail.width=1140;detail.height=510;const dc=detail.getContext('2d');dc.fillStyle='#e8f0ea';dc.fillRect(0,0,1140,510);
   frames.forEach((frame,index)=>{const x=(index%6)*190,y=Math.floor(index/6)*170;dc.save();dc.translate(x+95,y+72);dc.scale(4,4);FishMotion.prototype.draw.call({...frame,x:0,y:0,ripples:[],drops:[]},dc);dc.restore();dc.fillStyle='#304b38';dc.font='14px sans-serif';dc.fillText(({burst:'水下发力',jump:'跃出与回落',dive:'入水与展开',swim:'恢复巡游'})[frame.mode]+' · '+(index*8/60).toFixed(2)+'s',x+24,y+150);});
   return {sequence:canvas.toDataURL(),detail:detail.toDataURL()};
  });
  fs.writeFileSync(path.join(out,'fish-jump-sequence.png'),Buffer.from(sequence.sequence.split(',')[1],'base64'));
  fs.writeFileSync(path.join(out,'fish-body-sequence.png'),Buffer.from(sequence.detail.split(',')[1],'base64'));
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.locator('.wave-front').evaluate(el=>getComputedStyle(el).animationName),'none');
  assert.deepEqual(errors,[]);
  console.log('悬浮球验证通过：空球、球形水位、达标边界、超额、历史记录过滤、目标变更、拖拽调用、减少动态效果。');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});

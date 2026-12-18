const {chromium}=require('playwright');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
 const root=require('./client.cjs').client('desktop'),out=path.resolve(__dirname,'../../dist/ui-review');
 fs.mkdirSync(out,{recursive:true});
 const server=http.createServer((req,res)=>{
  const file=path.join(root,new URL(req.url,'http://localhost').pathname);
  if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.webp')?'image/webp':'text/html');res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:require('./browser-channel.cjs'),headless:true});
 try{
  const page=await browser.newPage({viewport:{width:226,height:396}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await require('./ball-summary.cjs')(page);
  await page.addInitScript(()=>{
   if(window!==top)return;
   window.fixture={settings:{goal:2000},goals:{'2020-01-01':2000},records:[]};window.drags=0;window.addCalls=0;window.drinkAmount=200;window.addFail=false;
   const initialAmount=Number(new URL(location.href).searchParams.get('amount'));
   if(initialAmount)fixture.records.push({id:'today',day:new Date().toLocaleDateString('sv-SE'),amount:initialAmount});
   if(new URL(location.href).searchParams.has('hidden')){window.mockHidden=true;Object.defineProperty(document,'hidden',{get:()=>window.mockHidden});}
   window.__TAURI__={core:{invoke:async (command,args)=>{
    if(command==='set_ball_summary')return sendSummary(args.content);
    if(command==='floating_ball_dragging')return window.holdDrag===true;
    if(command==='move_floating_ball'){window.moves++;return;}
    if(command==='add_floating_ball_water'){
     window.addCalls++;await new Promise(resolve=>setTimeout(resolve,120));
     if(window.addFail)throw Error('模拟保存失败');
     fixture.records.push({id:crypto.randomUUID(),day:new Date().toLocaleDateString('sv-SE'),amount:window.drinkAmount});
     window.publish();await new Promise(resolve=>setTimeout(resolve,60));
    }
    return structuredClone(fixture);
   }},event:{listen:async(name,fn)=>{if(name==='dismiss-ball-summary'){window.dismissSummary=fn;return;}window.publish=()=>fn({payload:structuredClone(fixture)});}},window:{getCurrentWindow:()=>({startDragging:async()=>{window.drags++;}})}};
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/floating-ball.html`);
  await page.waitForFunction(()=>document.querySelector('#percentage').textContent==='0%');
  const ball=page.locator('#water-ball');
  const dialog=page.frameLocator('#popup').getByRole('dialog'),cat=page.locator('#miaomiao');
  async function checkSummary(labels){
   await dialog.waitFor({state:'visible',timeout:4000});
   const [amount,progress,line]=await dialog.locator('p').allTextContents();
   assert.deepEqual([amount,progress],labels);
   assert.ok(line.length>0,'显示喵喵的中文对白');
   assert.ok(await dialog.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    return rect.left>=0&&rect.right<=innerWidth&&el.querySelector('.kitty').getBoundingClientRect().top>=0&&
     rect.bottom+12<=innerHeight&&
     [...el.querySelectorAll('p')].every(line=>line.scrollWidth<=line.clientWidth);
   }),'气泡和猫耳完整显示在喵喵头顶，文字不溢出');
  }
  await cat.dblclick();
  await checkSummary(['今天的第一杯在等你哦～','今日 0 ml　还差 2000 ml']);
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(),false);
  await page.evaluate(()=>{
   window.qingyinMacDrag=true;window.moves=0;window.selected=false;
   document.addEventListener('selectionchange',()=>{if(getSelection().toString())window.selected=true;});
  });
  assert.equal(await page.locator('.readout, .readout *').evaluateAll(els=>els.every(el=>{
   const style=getComputedStyle(el);
   return style.webkitUserSelect==='none'&&style.userSelect==='none'&&
    !el.dispatchEvent(new Event('selectstart',{bubbles:true,cancelable:true}));
  })),true,'禁止选中球内所有文字');
  // 直接按下，快速横穿百分比和提示文字，不预先点击激活。
  for(const [x,y] of [[92,300],[124,198],[92,327]]){
   const before=await page.evaluate(()=>moves);
   await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(46,330);
   assert.equal(await page.evaluate(()=>getSelection().toString()),'');
   await page.mouse.up();
   assert.ok(await page.evaluate(()=>moves)>before,'首次按下即可拖动');
  }
  assert.deepEqual(await page.evaluate(()=>{window.qingyinMacDrag=false;return [selected,addCalls]}),[false,0]);
  assert.equal(await ball.getAttribute('data-empty'),'true');
  assert.equal(await ball.evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
  assert.equal(await page.locator('#fish-entry-canvas, #vortex-canvas').count(),0,'不能保留球外鱼层或漩涡层');
  const animation=await page.locator('.wave-front').evaluate(el=>({timing:getComputedStyle(el).animationTimingFunction,direction:getComputedStyle(el).animationDirection}));
  assert.deepEqual(animation,{timing:'linear',direction:'normal'});
  const heights=await page.evaluate(()=>{
   const wave=document.querySelector('.wave-front'),flow=wave.getAnimations()[0];
   flow.pause();
   const samples=[0,950,1900].map(time=>{
    flow.currentTime=time;
    const {level,at}=readWaterSurface();
    const current=[0,31,62,93,124].map(x=>Math.round(at(x)-level));
    return [...current,Math.round(at(0,.95)-level)];
   });
   flow.play();
   return samples;
  });
  assert.deepEqual(heights,[[0,-6,0,6,0,-6],[-6,0,6,0,-6,0],[0,6,0,-6,0,6]],'水深判断应跟随前层波浪，并准确预测四分之一周期后的波面');
  for(const [amount,percent] of [[500,25],[1000,50],[1999,99],[2000,100],[2500,125],[0,0]]){
   await page.evaluate(amount=>{fixture.records=[{day:new Date().toLocaleDateString('sv-SE'),amount},{day:'2000-01-01',amount:5000}];publish();},amount);
   if(amount===0)await page.waitForFunction(()=>document.querySelector('#water-ball').getAttribute('aria-busy')==='false');
   assert.equal(await page.locator('#percentage').textContent(),`${percent}%`);
   assert.equal(await ball.getAttribute('data-full'),String(amount>=2000));
   assert.equal(await ball.getAttribute('aria-valuenow'),String(Math.min(100,percent)));
   if(amount===1000){assert.ok(Math.abs(await ball.evaluate(el=>parseFloat(el.style.getPropertyValue('--level')))-50)<0.001);}
   await page.waitForTimeout(1200);
   if(amount>=2000){
    const covered=await ball.evaluate(el=>{
     return getComputedStyle(el).backgroundImage.includes('linear-gradient')&&[...el.querySelectorAll('.wave')].every(wave=>getComputedStyle(wave).animationName==='none'&&getComputedStyle(wave).visibility==='hidden');
    });
    assert.ok(covered,'满水及超额时使用完整静态水体，不能残留波浪或顶部白色区域');
   }
   await page.screenshot({path:path.join(out,`floating-ball-${percent}.png`),omitBackground:true});
  }
  await page.evaluate(()=>{fixture.records=[{day:new Date().toLocaleDateString('sv-SE'),amount:1000}];fixture.goals[new Date().toLocaleDateString('sv-SE')]=1000;publish();});
  assert.equal(await page.locator('#percentage').textContent(),'100%');
  await page.mouse.click(94,324);assert.equal(await page.evaluate(()=>drags),0);
  await page.mouse.move(94,324);await page.mouse.down();await page.mouse.move(106,330,{steps:3});await page.mouse.up();
  assert.equal(await page.evaluate(()=>drags),1);
  await page.waitForTimeout(450);
  await page.evaluate(()=>{fixture.goals[new Date().toLocaleDateString('sv-SE')]=2000;fixture.records=[{id:'before',day:new Date().toLocaleDateString('sv-SE'),amount:1000}];publish();});
  await page.waitForTimeout(1200);
  assert.deepEqual(await ball.boundingBox(),{x:32,y:262,width:124,height:124});
  assert.deepEqual(await cat.boundingBox(),{x:82,y:148,width:112,height:212});
  await page.evaluate(async()=>{
   const el=document.querySelector('#miaomiao'),image=new Image();
   image.src=getComputedStyle(el).backgroundImage.split('"')[1];await image.decode();
   if(image.naturalWidth!==1152||image.naturalHeight!==1632)throw Error('端杯原画尺寸错误');
   window.qingyinMacDrag=true;window.moves=0;window.poses=[0];
   new MutationObserver(()=>{
    const pos=getComputedStyle(el);
    const frame=Math.round(parseFloat(pos.backgroundPositionX)*.03)+4*Math.round(parseFloat(pos.backgroundPositionY)*.02);
    if(frame!==poses.at(-1))poses.push(frame);
   }).observe(el,{attributes:true,attributeFilter:['style']});
  });
  await page.mouse.dblclick(124,198);
  await checkSummary(['上次喝了 1000 ml 哦～','今日 1000 ml　还差 1000 ml']);
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(()=>[addCalls,poses,fixture.records.length]),[0,[0],1],'双击喵喵只查看，不加水也不端杯');
  await dialog.getByRole('button').click();
  await ball.dblclick();
  await page.waitForFunction(()=>fixture.records.length===2);
  assert.equal(await page.evaluate(()=>fixture.records.at(-1).amount),200);
  await page.waitForFunction(()=>document.querySelector('#water-ball').classList.contains('is-filling'));
  assert.equal(await page.locator('#rain-canvas').isVisible(),true);
  assert.equal(await page.locator('#percentage').textContent(),'50%');
  await ball.dblclick();assert.equal(await page.evaluate(()=>addCalls),1);
  await page.waitForFunction(()=>poses.at(-1)>=2);
  await page.mouse.move(124,198);await page.mouse.down();await page.mouse.move(135,203);
  await page.waitForFunction(()=>moves>0);
  const frozen=await page.evaluate(()=>poses.at(-1));
  await page.waitForTimeout(280);
  assert.equal(await page.evaluate(()=>poses.at(-1)),frozen,'拖动时停在当前姿势');
  await page.mouse.up();
  await page.waitForFunction(()=>poses.at(-1)===11);
  assert.equal(await dialog.isVisible(),false,'端杯时不提前显示详情');
  await page.screenshot({path:path.join(out,'floating-ball-sip.png'),omitBackground:true});
  await page.waitForFunction(()=>poses.at(-1)===0);
  await checkSummary(['咕嘟～这次喝了 200 ml','今日 1200 ml　还差 800 ml']);
  await page.screenshot({path:path.join(out,'floating-ball-summary.png'),omitBackground:true});
  assert.deepEqual(await page.evaluate(()=>poses),[0,1,2,3,4,5,6,7,8,9,10,11,10,9,8,7,6,5,4,3,2,1,0]);
  assert.equal(await page.evaluate(()=>addCalls),1);
  const middle=Number((await page.locator('#percentage').textContent()).replace('%',''));
  assert.ok(middle>50&&middle<60,'雨中百分比应缓慢增长');
  await page.evaluate(()=>publish());assert.equal(await page.locator('#percentage').textContent(),middle+'%');
  await page.screenshot({path:path.join(out,'floating-ball-rain.png'),omitBackground:true});
  await page.waitForFunction(()=>document.querySelector('#water-ball').getAttribute('aria-busy')==='false',{},{timeout:12000});
  assert.equal(await page.locator('#percentage').textContent(),'60%');
  assert.equal(await page.locator('#rain-canvas').isVisible(),false);
  assert.equal(await ball.getAttribute('title'),null);
  assert.equal(await dialog.isVisible(),false,'饮水详情应自动收起');
  await cat.dblclick();
  await checkSummary(['上次喝了 200 ml 哦～','今日 1200 ml　还差 800 ml']);
  await page.screenshot({path:path.join(out,'floating-ball-query.png'),omitBackground:true});
  await page.evaluate(()=>{window.addFail=true;});await ball.dblclick();
  await page.waitForFunction(()=>document.querySelector('#caption').textContent==='记录失败，请重试');
  assert.equal(await dialog.isVisible(),false,'保存失败不显示成功详情');
  assert.equal(await page.evaluate(()=>fixture.records.length),2);
  assert.equal(await page.locator('#percentage').textContent(),'60%');
  assert.equal(await page.locator('#rain-canvas').isVisible(),false);
  await page.evaluate(()=>{window.addFail=false;window.drinkAmount=350;});
  await page.emulateMedia({reducedMotion:'reduce'});await ball.dblclick();
  await page.waitForFunction(()=>fixture.records.length===3&&document.querySelector('#water-ball').getAttribute('aria-busy')==='false');
  assert.equal(await page.evaluate(()=>fixture.records.at(-1).amount),350);
  assert.equal(await page.locator('#percentage').textContent(),'77%');
  await checkSummary(['咕嘟～这次喝了 350 ml','今日 1550 ml　还差 450 ml']);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(()=>poses.length),23,'保存失败和减少动态效果时均不播放');
  assert.equal(await page.locator('#rain-canvas').isVisible(),false);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.evaluate(()=>{fixture.records=[{id:'almost-full',day:new Date().toLocaleDateString('sv-SE'),amount:1900}];window.drinkAmount=350;publish();});
  await page.waitForTimeout(1200);await ball.dblclick();
  await page.waitForFunction(()=>document.querySelector('#water-ball').classList.contains('is-filling'));
  const rise=await page.evaluate(()=>new Promise(resolve=>{
   let previous,previousPercent=95,maxSpeed=0,backwards=false;
   function sample(time){
    const y=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.water')).transform).m42;
    const percent=parseInt(document.querySelector('#percentage').textContent);
    if(previous&&time>previous.time)maxSpeed=Math.max(maxSpeed,Math.abs(y-previous.y)/(time-previous.time));
    if(percent<previousPercent)backwards=true;previousPercent=percent;previous={time,y};
    if(document.querySelector('#water-ball').getAttribute('aria-busy')==='false')resolve({maxSpeed,backwards,percent,y});else requestAnimationFrame(sample);
   }requestAnimationFrame(sample);
  }));
  assert.equal(rise.backwards,false);assert.equal(rise.percent,112);
  assert.ok(rise.maxSpeed<.02,'跨过达标点时水面不能突然跳到满格');
  await page.evaluate(()=>{window.rainEvents=0;window.addEventListener('water-rain',event=>{if(event.detail.raining)window.rainEvents++;});});
  await ball.dblclick();
  await page.waitForFunction(()=>document.querySelector('#percentage').textContent==='130%');
  await checkSummary(['咕嘟～这次喝了 350 ml','今日 2600 ml　已达标']);
  await page.screenshot({path:path.join(out,'floating-ball-goal.png'),omitBackground:true});
  assert.equal(await page.evaluate(()=>rainEvents),0,'满水后双击仍记账，但不能再开始下雨');
  assert.equal(await page.locator('#rain-canvas').isVisible(),false);
  assert.equal(await ball.getAttribute('aria-busy'),'false');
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
  const closeSwimming=await page.evaluate(()=>{
   let seed=4;const school=new FishSchool(()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;});
   const canvases=[0,1].map(()=>Object.assign(document.createElement('canvas'),{width:124,height:124}));
   let overlap=false,nearest=Infinity,preview;
   for(let frame=0;frame<2400;frame++){
    school.step(1/60,62,.6,frame<1500);
    if(frame%5||school.fish.length<2||school.fish.some(f=>f.entry))continue;
    const pixels=school.fish.map((fish,i)=>{
     const ctx=canvases[i].getContext('2d');ctx.clearRect(0,0,124,124);
     FishMotion.prototype.draw.call({...fish,ripples:[],drops:[]},ctx);
     return ctx.getImageData(0,0,124,124).data;
    });
    for(let i=3;i<pixels[0].length;i+=4)if(pixels[0][i]>64&&pixels[1][i]>64)overlap=true;
    const [a,b]=school.fish,distance=Math.hypot(a.x-b.x,a.y-b.y);
    if(a.mode==='swim'&&b.mode==='swim'&&distance<nearest){
     nearest=distance;const canvas=Object.assign(document.createElement('canvas'),{width:248,height:248}),ctx=canvas.getContext('2d');
     ctx.scale(2,2);ctx.beginPath();ctx.arc(62,62,60,0,Math.PI*2);ctx.clip();ctx.fillStyle='#e8f0ea';ctx.fillRect(0,0,124,124);ctx.fillStyle='#78ad90';ctx.fillRect(0,62,124,62);
     for(const fish of school.fish)FishMotion.prototype.draw.call({...fish,ripples:[],drops:[]},ctx);preview=canvas.toDataURL();
    }
   }
   return {overlap,nearest,preview};
  });
  assert.equal(closeSwimming.overlap,false,'实际鱼身和鱼鳍像素不能穿叠');
  assert.ok(closeSwimming.nearest<20,'实际巡游应允许靠近');
  fs.writeFileSync(path.join(out,'fish-near-pass.png'),Buffer.from(closeSwimming.preview.split(',')[1],'base64'));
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
  await page.emulateMedia({reducedMotion:'no-preference'});
  for(const amount of [200,1500,2400]){
   await page.goto(`http://127.0.0.1:${server.address().port}/floating-ball.html?amount=${amount}`);
   await page.waitForFunction(()=>document.querySelector('#water-ball').classList.contains('is-filling'));
   assert.equal(await page.locator('#rain-canvas').isVisible(),false,'首次注水不下雨');
   assert.ok(parseInt(await page.locator('#percentage').textContent())<5,'启动从空球开始');
   const startupPromise=page.evaluate(()=>new Promise(resolve=>{
    let last=-1,lastY=124,backwards=false,earlyFish=false,rainWhenFull=false,maxSpeed=0,lastTime,outsideFish=false,frames=0;
    function sample(time){
     const ball=document.querySelector('#water-ball'),percent=parseInt(document.querySelector('#percentage').textContent),count=Number(ball.dataset.fishCount)||0;
     const y=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.water')).transform).m42;
     backwards ||= percent<last||y>lastY+.01;
     earlyFish ||= percent<20&&count>0||percent<50&&count>1;
     rainWhenFull ||= percent>=100&&!document.querySelector('#rain-canvas').hidden;
     if(frames++%8===0){
      const canvas=document.querySelector('#fish-canvas'),data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data,scale=canvas.width/124;
      for(let i=3;i<data.length;i+=4)if(data[i]){const p=(i-3)/4,x=p%canvas.width,y=Math.floor(p/canvas.width);if(Math.hypot((x+.5)/scale-62,(y+.5)/scale-62)>61)outsideFish=true;}
     }
     if(lastTime)maxSpeed=Math.max(maxSpeed,Math.abs(y-lastY)/(time-lastTime));
     last=percent;lastY=y;lastTime=time;publish();
     if(ball.getAttribute('aria-busy')==='false')resolve({backwards,earlyFish,rainWhenFull,maxSpeed,percent,outsideFish});else requestAnimationFrame(sample);
    }requestAnimationFrame(sample);
   }));
   await page.waitForTimeout(3800);
   await page.screenshot({path:path.join(out,`floating-ball-rise-${amount}.png`),omitBackground:true});
   const startup=await startupPromise;
   assert.equal(startup.backwards,false);assert.equal(startup.earlyFish,false);assert.equal(startup.rainWhenFull,false);
   assert.equal(startup.outsideFish,false,'入场过程中鱼不能显示在球体外');
   assert.ok(startup.maxSpeed<.03,'启动注水应平缓连续，不被重复广播打断');
   assert.equal(startup.percent,amount/20);assert.equal(await page.evaluate(()=>addCalls),0,'启动动画不新增饮水记录');
   await page.waitForFunction(count=>Number(document.querySelector('#water-ball').dataset.fishCount)===count,amount<400?0:2);
   await page.screenshot({path:path.join(out,`floating-ball-startup-${amount}.png`),omitBackground:true});
  }
  await page.goto(`http://127.0.0.1:${server.address().port}/floating-ball.html?amount=800&hidden`);
  await page.waitForFunction(()=>document.querySelector('#percentage').textContent==='0%');
  assert.equal(await page.locator('#vortex-canvas').count(),0);
  await page.evaluate(()=>{window.mockHidden=false;document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForFunction(()=>document.querySelector('#water-ball').classList.contains('is-filling'));
  await page.waitForTimeout(1200);
  await page.evaluate(()=>{
   const ball=document.querySelector('#water-ball');
   ball.dispatchEvent(new MouseEvent('dblclick',{button:0}));ball.dispatchEvent(new MouseEvent('dblclick',{button:0}));
  });
  await page.waitForFunction(()=>fixture.records.length===2);
  assert.equal(await page.evaluate(()=>addCalls),1,'初始涨水中也不能重复提交同一笔正在保存的记录');
  assert.equal(await page.locator('#rain-canvas').isVisible(),true,'初始涨水中双击需要叠加下雨');
  const combinedPromise=page.evaluate(()=>new Promise(resolve=>{
   let last=-1,backwards=false,lastY=124,lastTime,maxSpeed=0;
   const sample=time=>{
    const ball=document.querySelector('#water-ball'),percent=parseInt(document.querySelector('#percentage').textContent);
    const y=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.water')).transform).m42;
    backwards ||= percent<last||y>lastY+.01;
    if(lastTime)maxSpeed=Math.max(maxSpeed,Math.abs(y-lastY)/(time-lastTime));last=percent;lastY=y;lastTime=time;publish();
    if(ball.getAttribute('aria-busy')==='false')resolve({backwards,maxSpeed,percent});else requestAnimationFrame(sample);
   };requestAnimationFrame(sample);
  }));
  await page.waitForTimeout(3500);
  await page.screenshot({path:path.join(out,'floating-ball-rise-and-rain.png'),omitBackground:true});
  const combined=await combinedPromise;
  assert.equal(combined.backwards,false);assert.ok(combined.maxSpeed<.03);assert.equal(combined.percent,50);
  assert.equal(await page.evaluate(()=>fixture.records.reduce((sum,r)=>sum+r.amount,0)),1000);
  assert.equal(await page.locator('#vortex-canvas').count(),0);assert.equal(await page.locator('#rain-canvas').isVisible(),false);
  await page.goto(`http://127.0.0.1:${server.address().port}/floating-ball.html?amount=800`);
  await page.waitForFunction(()=>document.querySelector('#water-ball').classList.contains('is-filling'));
  await page.waitForTimeout(1200);await page.evaluate(()=>{window.addFail=true;});await ball.dblclick();
  await page.waitForFunction(()=>document.querySelector('#caption').textContent==='记录失败，请重试');
  assert.equal(await page.locator('#rain-canvas').isVisible(),false);
  await page.waitForFunction(()=>document.querySelector('#water-ball').getAttribute('aria-busy')==='false',{},{timeout:12000});
  assert.equal(await page.locator('#percentage').textContent(),'40%');assert.equal(await page.evaluate(()=>fixture.records.length),1);
  await page.evaluate(()=>{fixture.records=[{id:'keep',day:new Date().toLocaleDateString('sv-SE'),amount:800},{id:'remove',day:new Date().toLocaleDateString('sv-SE'),amount:1600}];publish();});
  await page.waitForTimeout(4500);
  await page.evaluate(()=>{fixture.records=fixture.records.filter(r=>r.id!=='remove');publish();});
  const drainingPromise=page.evaluate(()=>new Promise(resolve=>{
   let last=120,lastY=-15,backwards=false,airborne=false,maxSpeed=0,lastTime;
   function sample(time){
    const ball=document.querySelector('#water-ball'),percent=parseInt(document.querySelector('#percentage').textContent);
    const surface=new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.water')).transform).m42;
    backwards ||= percent>last||surface<lastY-.01;
    if(lastTime)maxSpeed=Math.max(maxSpeed,Math.abs(surface-lastY)/(time-lastTime));last=percent;lastY=surface;lastTime=time;
    const canvas=document.querySelector('#fish-canvas'),data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    const limit=Math.max(0,Math.floor((surface-3)*canvas.width/124))*canvas.width*4;
    for(let i=3;i<Math.min(limit,data.length);i+=4)if(data[i])airborne=true;
    publish();
    if(ball.getAttribute('aria-busy')==='false')resolve({backwards,airborne,maxSpeed,percent});else requestAnimationFrame(sample);
   }requestAnimationFrame(sample);
  }));
  await page.waitForTimeout(1800);await page.screenshot({path:path.join(out,'floating-ball-draining.png'),omitBackground:true});
  const draining=await drainingPromise;
  assert.equal(draining.backwards,false);assert.equal(draining.airborne,false);assert.ok(draining.maxSpeed<.07);assert.equal(draining.percent,40);
  await page.waitForFunction(()=>document.querySelector('#water-ball').dataset.fishCount==='1');
  await page.evaluate(()=>{fixture.records=[];publish();});
  await page.waitForFunction(()=>document.querySelector('#water-ball').getAttribute('aria-busy')==='false'&&document.querySelector('#water-ball').dataset.fishCount==='0');
  assert.equal(await page.locator('#percentage').textContent(),'0%');assert.equal(await page.evaluate(()=>fixture.records.length),0);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto(`http://127.0.0.1:${server.address().port}/floating-ball.html?amount=1500`);
  await page.waitForFunction(()=>document.querySelector('#percentage').textContent==='75%'&&document.querySelector('#water-ball').dataset.fishCount==='2');
  assert.equal(await page.locator('#vortex-canvas').count(),0);assert.equal(await page.locator('#rain-canvas').isVisible(),false);
  assert.deepEqual(errors,[]);
  console.log('悬浮球验证通过：启动初始涨水注水、隐藏窗口延迟入场、初始涨水与下雨叠加、追加水量连续上升、保存失败保留初始涨水、分级游鱼、满水无雨、拖拽与双击区分、失败回滚和减少动态效果。');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});

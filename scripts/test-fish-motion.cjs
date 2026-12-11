const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const scope={window:{},document:{getElementById:()=>null},Math};
vm.runInNewContext(fs.readFileSync('src/js/fish.js','utf8'),scope);
const FishMotion=scope.window.FishMotion;
let jumps=0,dives=0,largestStep=0,bodyBend=0,jumpBend=0;
for(const hz of [30,60,120])for(const surface of [40,58,74])for(let seed=1;seed<=3;seed++){
 let rng=seed;const fish=new FishMotion(()=>{rng=(rng*1664525+1013904223)>>>0;return rng/4294967296;});
 fish.y=Math.max(88,surface+10);
 for(let frame=0;frame<hz*180;frame++){
  const before={x:fish.x,y:fish.y,vx:fish.vx,vy:fish.vy,angle:fish.angle,mode:fish.mode};
  fish.step(1/hz,surface);
  assert.equal(fish.spine.length,11,'必须由多节躯干变形');
  for(let i=1;i<fish.spine.length;i++){
   const a=fish.spine[i-1],b=fish.spine[i];
   assert.ok(Math.abs(Math.hypot(b.x-a.x,b.y-a.y)-2.2)<1e-8,'身体弯曲时不能拉伸或缩成一条线');
   assert.ok(Math.abs(b.angle-a.angle)<=.320001,'相邻身体段不能出现折角');
  }
  if(Math.abs(fish.turnRate)>1)bodyBend=Math.max(bodyBend,Math.abs(fish.spine[5].angle));
  if(fish.mode==='jump'||fish.mode==='dive')jumpBend=Math.max(jumpBend,Math.abs(fish.spine[7].angle));
  const moved=Math.hypot(fish.x-before.x,fish.y-before.y),turned=Math.abs(Math.atan2(Math.sin(fish.angle-before.angle),Math.cos(fish.angle-before.angle)));
  largestStep=Math.max(largestStep,moved);
  assert.ok(moved<3.1,`坐标跳变 ${moved} ${before.mode}->${fish.mode}`);
  assert.ok(turned<=8/hz+.00001,'身体朝向突变');
  assert.ok(Math.hypot(fish.x-62,fish.y-62)<59,'游出球体');
  if(fish.mode==='jump'&&before.mode!=='jump'){
   assert.equal(before.mode,'burst');
   assert.ok(Math.max(...fish.contactPoints().map(p=>p.y))<surface,'尾部完全离水后才能结束水下发力');jumps++;
  }
  if(before.mode==='jump'&&fish.mode==='jump'){
   assert.ok(Math.abs(fish.vx-before.vx)<.00001,'离水后水平速度应连续');
   assert.ok(Math.abs(fish.vy-before.vy-160/hz)<.00001,'离水后应沿抛物线运动');
  }
  if(before.mode==='jump'&&fish.mode==='dive'){
   assert.ok(fish.worldPoint(fish.spine[0]).y>=surface,'鱼头触水时进入入水阶段');
   dives++;assert.ok(fish.vy>0,'入水时保持向下速度');assert.ok(Math.abs(fish.vx-before.vx)<.00001,'入水瞬间不能重置动量');
  }
 }
}
assert.ok(bodyBend>.3&&jumpBend>.6,'转向和跃水必须使躯干发生明显弯曲');
assert.ok(jumps>=20&&dives>=20,'应有足够完整的跃出和入水周期');
console.log(`游鱼连续性检查通过：${jumps} 次跃出、${dives} 次入水，覆盖 30/60/120 帧及不同水位，最大单帧位移 ${largestStep.toFixed(2)} px。`);

// 固定运动路线，单独检查身体主动摆动，避免把整体转向误当成躯干变形。
const straight=new FishMotion(()=>.5),tails=[],torsos=[];
for(let i=0;i<240;i++){
 straight.phase=i/60*8;straight.updateSpine(1/60);
 tails.push(straight.spine[10].y);torsos.push(straight.spine[6].y);
}
const span=values=>Math.max(...values)-Math.min(...values);
assert.ok(span(tails)>5,'原始尺寸下尾柄应有可见的左右摆幅');
assert.ok(span(torsos)>1,'躯干也必须参与波动，不能只有尾鳍摆动');
for(const direction of [-1,1]){
 const fish=new FishMotion();fish.turnIntent=direction*2.8;fish.turnRate=direction*2;
 for(let i=1;i<=30;i++)fish.updateSpine(1/60);
 assert.ok(fish.bend*direction<-.8,'转向应主动形成弯身姿态');
 fish.turnIntent=0;fish.turnRate=0;
 for(let i=0;i<60;i++)fish.updateSpine(1/60);
 assert.ok(Math.abs(fish.bend)<.01,'转向结束后应平滑释放曲率');
}
const quiet=new FishMotion();quiet.step(1/60,58,true);
assert.ok(quiet.spine.every(p=>Math.abs(p.y)<1e-9),'减少动态效果时不残留身体波动');
console.log(`身体变形检查通过：尾柄摆幅 ${span(tails).toFixed(2)} px，躯干摆幅 ${span(torsos).toFixed(2)} px，左右转弯、曲率释放和水面接触时机。`);

// 雨中跃起之间必须完整入水并停留，雨停后完成当前动作再回到巡游。
for(const surface of [40,58,74,86,100])for(let seed=1;seed<=3;seed++){
 let rng=seed;const fish=new FishMotion(()=>{rng=(rng*1664525+1013904223)>>>0;return rng/4294967296;});
 for(let i=0;i<300;i++)fish.step(1/60,surface);
 fish.setRaining(true);let count=0,swimSince=null,underwater=false;
 for(let i=0;i<720;i++){
  const old=fish.mode;fish.step(1/60,surface);
  assert.ok(Number.isFinite(fish.x+fish.y)&&Math.hypot(fish.x-62,fish.y-62)<59,'雨中不能游出球体');
  if(old==='dive'&&fish.mode==='swim'){swimSince=fish.time;underwater=false;}
  if(swimSince!==null&&fish.mode==='swim'&&fish.contactPoints().every(p=>p.y>surface))underwater=true;
  if(fish.mode==='jump'&&old!=='jump'){
   if(count){assert.ok(underwater,'再次跃起前应游回水中');assert.ok(fish.time-swimSince>1.1,'两次跃起之间应保留水下游动时间');}
   count++;
  }
 }
 assert.ok(count>=2,'雨中应有多次交替的游动和跃起');
 fish.setRaining(false);
 for(let i=0;i<360;i++)fish.step(1/60,surface);
 assert.equal(fish.mode,'swim','雨停后应恢复巡游');
 assert.ok(fish.nextJump>fish.time,'雨停后恢复普通跃水间隔');
}
console.log('雨中动作检查通过：多水位下交替游动与跃水，雨停后恢复巡游。');

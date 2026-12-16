const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const scope={window:{},document:{getElementById:()=>null},Math};
vm.runInNewContext(fs.readFileSync(require.resolve('../../apps/desktop/src/js/fish.js'),'utf8'),scope);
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

const FishSchool=scope.window.FishSchool;
// 前层波浪每 3.8 秒左移一个周期。覆盖浅水转身、起跳准备、雨停和入水后的巡游。
for(const level of [62,75,89,50,35]){
 let seed=7,landings=0;
 const group=new FishSchool(()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;});
 for(let frame=0;frame<3600;frame++){
  const at=(x,ahead=0)=>{
   const phase=(x/62+(frame/60+ahead)/1.9+2)%2;
   const t=phase%1;
   return level+(phase<1?-6:6)*(1-(2*t-1)**2);
  };
  const previous=group.fish.map(f=>({mode:f.mode,y:f.y,entry:!!f.entry}));
  group.step(1/60,level,level<=62?.5:.25,frame<2100,false,false,at);
  for(const fish of group.fish){
   if(fish.entry)continue;
   const old=previous[fish.id];
   if(fish.mode==='swim'||fish.mode==='prepare'){
    assert.ok(group.hull(fish).every(p=>p.y>=at(p.x)),`鱼身或鱼鳍越过波面，水位 ${level}，帧 ${frame}，状态 ${fish.mode}`);
    if(!old.entry)assert.ok(fish.y-old.y-fish.vy/60<.25,`随波面下移时不能突然下沉，水位 ${level}，帧 ${frame}`);
   }
   if(old.mode==='jump'&&fish.mode==='dive'){
    const nose=fish.worldPoint(fish.spine[0]);
    assert.ok(nose.y>=at(nose.x),'鱼头触及当前位置的波面后才能入水');
    landings++;
   }
  }
 }
 assert.ok(landings>0,'仍应保留主动跃水和入水');
}
console.log('动态波面检查通过：巡游、准备和跃水后恢复时鱼身与鱼鳍均在水下。');

let schoolJumps=0,schoolMaxStep=0,nearPasses=0;
for(const hz of [30,60,120])for(const surface of [62,50,35,-14.88])for(let seed=1;seed<=3;seed++){
 let rng=seed;
 const school=new FishSchool(()=>{rng=(rng*1664525+1013904223)>>>0;return rng/4294967296;});
 const jumpers=new Set();
 for(let frame=0;frame<hz*60;frame++){
  const before=school.fish.map(f=>({x:f.x,y:f.y,mode:f.mode,entry:!!f.entry}));
  school.step(1/hz,surface,surface<0?1:.6,frame<hz*45);
  assert.ok(school.fish.filter(f=>f.mode!=='swim').length<=1,'只能一条鱼准备、跃出或入水');
  for(let i=0;i<school.fish.length;i++){
   const fish=school.fish[i],old=before[i];
   if(old&&!old.entry&&!fish.entry){
    const distance=Math.hypot(fish.x-old.x,fish.y-old.y);schoolMaxStep=Math.max(schoolMaxStep,distance);
    assert.ok(distance<4.5,`双鱼运动不能瞬移：${distance} px，${surface} / ${hz} / ${seed}，${old.mode}->${fish.mode}`);
   }
   if(fish.mode==='jump'&&old?.mode!=='jump'){schoolJumps++;jumpers.add(fish.id);}
  }
  const [a,b]=school.fish;
  if(b){
   assert.ok(school.contact(a,b).gap>=-.01,'包括入场、跃水和回落在内，两条鱼的完整轮廓都不能重叠');
   if(!a.entry&&!b.entry&&a.mode==='swim'&&b.mode==='swim'&&Math.hypot(a.x-b.x,a.y-b.y)<20&&school.contact(a,b).gap<3)nearPasses++;
  }
 }
 assert.equal(school.fish.length,2);
 assert.ok(school.fish.every(f=>!f.entry&&f.mode==='swim'),'入场应完成，雨停后应恢复巡游');
 if(surface>32)assert.equal(jumpers.size,2,'两条鱼都应获得跃水机会');
}
const school=new FishSchool(()=>.5);
const closeSchool=new FishSchool(()=>.5),left=new FishMotion(()=>.5),right=new FishMotion(()=>.5);
for(const fish of [left,right]){fish.scale=.8;fish.x=55;fish.angle=0;fish.vx=14;fish.vy=0;}
left.y=80;right.y=90;closeSchool.fish=[left,right];
assert.ok(closeSchool.contact(left,right).gap>0,'相距十像素的并排鱼身仍然可以互不重叠');
assert.equal(closeSchool.avoid(left,0,14).angle,0,'平行靠近游动时不应强制转头排斥');
closeSchool.separate(62);assert.equal(left.y,80);assert.equal(right.y,90);
right.y=83;assert.ok(closeSchool.contact(left,right).gap<0);
closeSchool.separate(62);assert.ok(closeSchool.contact(left,right).gap>=0,'真正碰到身体时才进行分离');
assert.ok(nearPasses>20,'随机巡游中应自然出现贴近经过，而不是一直保持大间距');
school.step(.016,110,.1,true);assert.equal(school.fish.length,0,'水太少时不显示鱼');
school.step(.016,100,.5,true);assert.equal(school.fish.length,0,'水位动画尚未上升时不能提前入场');
school.step(.016,89,.2,true);assert.equal(school.fish.length,1);
assert.ok(school.fish[0].y>62&&Math.hypot(school.fish[0].x-62,school.fish[0].y-62)>60,'第一条鱼从下半部边缘游入');
for(let i=0;i<300;i++)school.step(1/60,89,.2,false);
assert.ok(!school.fish[0].entry,'第一条鱼应完成入场');
school.step(.016,63,.49);assert.equal(school.fish.length,1);
school.step(.016,62,.5);assert.equal(school.fish.length,2);
assert.ok(school.fish[1].y>62&&Math.hypot(school.fish[1].x-62,school.fish[1].y-62)>60,'第二条鱼也从下半部边缘游入');
school.step(.016,62,.5,false,true);school.step(.016,62,.5,false,true);
const still=school.fish.map(f=>[f.x,f.y]);school.step(.016,62,.5,false,true);
assert.deepEqual(school.fish.map(f=>[f.x,f.y]),still,'减少动态效果时双鱼保持静止且分离');
school.step(.016,110,.1);assert.ok(school.fish.every(f=>f.exit),'饮水量撤回到浅水时先向下缘游出');
for(let i=0;i<120;i++)school.step(1/60,110,.1);
assert.equal(school.fish.length,0,'游到下缘后才完成退场');
console.log(`双鱼检查通过：${nearPasses} 帧自然靠近、${schoolJumps} 次互斥跃水、轮廓无重叠，最大单帧位移 ${schoolMaxStep.toFixed(2)} px。`);

const surfaceFor=progress=>{
 if(progress>=1)return -14.88;
 let low=0,high=1;
 for(let i=0;i<24;i++){const h=(low+high)/2;if(h*h*(3-2*h)<progress)low=h;else high=h;}
 return (1-(low+high)/2)*124;
};
for(const hz of [30,60,120]){
 let seed=7;const filling=new FishSchool(()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;});
 let from=0;
 for(const to of [.35,.65,1.15]){
  for(let frame=0;frame<hz*12;frame++){
   const t=Math.min(1,frame/(hz*8)),p=t*t*(3-2*t),progress=from+(to-from)*p;
   const surface=surfaceFor(from)+(surfaceFor(to)-surfaceFor(from))*p;
   filling.step(1/hz,surface,progress,t<1);
   assert.ok(filling.fish.filter(f=>f.mode!=='swim').length<=1,'涨水途中也只能一条鱼跃水');
   const [a,b]=filling.fish;
   if(b)assert.ok(filling.contact(a,b).gap>=-.01,'涨水及入场时也不能重叠');
  }
  from=to;
 }
 assert.equal(filling.fish.length,2);assert.equal(filling.raining,false);
}
console.log('持续涨水检查通过：从空球跨过第一条鱼、第二条鱼和满水阈值，入场、避让与跃水互斥保持有效。');

for(const hz of [30,60,120]){
 let seed=9;const draining=new FishSchool(()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;});
 for(let i=0;i<hz*8;i++)draining.step(1/hz,45,.7);
 const gold=draining.fish.find(f=>f.id===0),blue=draining.fish.find(f=>f.id===1);
 assert.notDeepEqual(gold.palette,blue.palette,'两条鱼必须使用不同配色');
 assert.ok(blue.scale>gold.scale&&blue.scale/gold.scale<1.2,'后进入的浅蓝色鱼应略大，不能夸张放大');
 let blueExited=false,goldExited=false;
 for(let i=0;i<hz*6;i++){
  const t=Math.min(1,i/(hz*3.6)),p=t*t*(3-2*t),progress=.7*(1-p),surface=45+(124-45)*p;
  draining.step(1/hz,surface,progress,false,false,t<1);
  const a=draining.fish.find(f=>f.id===0),b=draining.fish.find(f=>f.id===1);
  if(progress>=.5&&b)assert.ok(!b.exit,'未低于 50% 时不能提前让第二条鱼退场');
  if(b?.exit){blueExited=true;assert.ok(b.y>=b.exit.start.y,'浅蓝色鱼应朝下缘游出');}
  if(a?.exit){goldExited=true;assert.ok(progress<.2,'第一条金色鱼应保留到浅水阈值');}
  if(a&&b)assert.ok(draining.contact(a,b).gap>=-.05,'下降和退场时也不能穿叠');
 }
 assert.ok(blueExited&&goldExited);assert.equal(draining.fish.length,0);
}
console.log('下降检查通过：双鱼配色区分，低于 50% 后进入的鱼下游退场，浅水时第一条鱼再退场。');

// 覆盖退场鱼从后方追上球底巡游鱼的情况，退场曲线也必须让行。
for(let seed=1;seed<=20;seed++){
 let rng=seed;const group=new FishSchool(()=>{rng=(rng*1664525+1013904223)>>>0;return rng/4294967296;});
 for(let i=0;i<360+seed*25;i++)group.step(1/60,50,.65,true);
 for(let i=0;i<360;i++){
  const t=Math.min(1,i/216),p=t*t*(3-2*t);group.step(1/60,50+74*p,.65*(1-p),false,false,t<1);
  const [a,b]=group.fish;if(b)assert.ok(group.contact(a,b).gap>=-.05,`退场追尾，种子 ${seed}，帧 ${i}`);
 }
 assert.equal(group.fish.length,0);
}
console.log('退场追尾检查通过：20 组不同巡游位置均能让行并从下缘离开。');

const entrances=new Set(),exits=new Set();
for(let seed=1;seed<=20;seed++){
 let rng=seed;const group=new FishSchool(()=>{rng=(rng*1664525+1013904223)>>>0;return rng/4294967296;});
 group.step(1/60,62,.6);
 for(const fish of group.fish){const start=fish.entry.start;assert.ok(start.y>62);entrances.add(Math.round(start.x)+','+Math.round(start.y));}
 for(let i=0;i<240;i++)group.step(1/60,62,.6);
 group.step(1/60,62,.49,false,false,true);
 const blue=group.fish.find(f=>f.id===1),end=blue.exit.end;
 assert.ok(end.y>62&&end.y>blue.exit.start.y,'随机退场必须向下并越过下半部边缘');
 exits.add(Math.round(end.x)+','+Math.round(end.y));
 assert.ok(Math.hypot(end.x-62,end.y-62)>60+group.radius(blue),'尾鳍完全被边缘遮住后才能结束退场');
}
assert.ok(entrances.size>15&&exits.size>15,'进出位置应有足够随机变化，不能重复走固定出入口');
console.log('随机下缘检查通过：进出位置均限定下半部且有随机变化，浅蓝色鱼稍大。');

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
   assert.ok(Math.abs(b.angle-a.angle)<=.240001,'相邻身体段不能出现折角');
  }
  if(Math.abs(fish.turnRate)>1)bodyBend=Math.max(bodyBend,Math.abs(fish.spine[5].angle));
  if(fish.mode==='jump'||fish.mode==='dive')jumpBend=Math.max(jumpBend,Math.abs(fish.spine[7].angle));
  const moved=Math.hypot(fish.x-before.x,fish.y-before.y),turned=Math.abs(Math.atan2(Math.sin(fish.angle-before.angle),Math.cos(fish.angle-before.angle)));
  largestStep=Math.max(largestStep,moved);
  assert.ok(moved<3.1,`坐标跳变 ${moved} ${before.mode}->${fish.mode}`);
  assert.ok(turned<=6/hz+.00001,'身体朝向突变');
  assert.ok(Math.hypot(fish.x-62,fish.y-62)<59,'游出球体');
  if(fish.mode==='jump'&&before.mode!=='jump'){assert.equal(before.mode,'burst');jumps++;}
  if(before.mode==='jump'&&fish.mode==='jump'){
   assert.ok(Math.abs(fish.vx-before.vx)<.00001,'离水后水平速度应连续');
   assert.ok(Math.abs(fish.vy-before.vy-160/hz)<.00001,'离水后应沿抛物线运动');
  }
  if(before.mode==='jump'&&fish.mode==='dive'){
   dives++;assert.ok(fish.vy>0,'入水时保持向下速度');assert.ok(Math.abs(fish.vx-before.vx)<.00001,'入水瞬间不能重置动量');
  }
 }
}
assert.ok(bodyBend>.3&&jumpBend>.6,'转向和跃水必须使躯干发生明显弯曲');
assert.ok(jumps>=20&&dives>=20,'应有足够完整的跃出和入水周期');
console.log(`游鱼连续性检查通过：${jumps} 次跃出、${dives} 次入水，覆盖 30/60/120 帧及不同水位，最大单帧位移 ${largestStep.toFixed(2)} px。`);

for(const direction of [-1,1]){
 const fish=new FishMotion();
 for(let i=1;i<=30;i++){fish.time=i/60;fish.angle=direction*i*.04;fish.updateSpine(1/60);}
 assert.ok(fish.spine[5].angle*direction<-.15,'前躯应在头部转向后跟随');
 assert.ok(Math.abs(fish.spine[10].angle)>Math.abs(fish.spine[5].angle),'尾部应比躯干有更明显的滞后');
}
console.log('身体变形检查通过：左右转身、入水弯曲、逐节滞后、固定节长与关节连续性。');

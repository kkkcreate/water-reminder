const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const scope={window:{},document:{getElementById:()=>null},Math};
vm.runInNewContext(fs.readFileSync('src/js/fish.js','utf8'),scope);
const FishMotion=scope.window.FishMotion;
let jumps=0,dives=0,largestStep=0;
for(const hz of [30,60,120])for(const surface of [40,58,74])for(let seed=1;seed<=3;seed++){
 let rng=seed;const fish=new FishMotion(()=>{rng=(rng*1664525+1013904223)>>>0;return rng/4294967296;});
 fish.y=Math.max(88,surface+10);
 for(let frame=0;frame<hz*180;frame++){
  const before={x:fish.x,y:fish.y,vx:fish.vx,vy:fish.vy,angle:fish.angle,mode:fish.mode};
  fish.step(1/hz,surface);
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
assert.ok(jumps>=20&&dives>=20,'应有足够完整的跃出和入水周期');
console.log(`游鱼连续性检查通过：${jumps} 次跃出、${dives} 次入水，覆盖 30/60/120 帧及不同水位，最大单帧位移 ${largestStep.toFixed(2)} px。`);

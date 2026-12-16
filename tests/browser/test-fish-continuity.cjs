const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');const s={window:{},document:{getElementById:()=>null},Math};vm.runInNewContext(fs.readFileSync(require.resolve('../../apps/desktop/src/js/fish.js'),'utf8'),s);let rng=7;const school=new s.window.FishSchool(()=>{rng=(rng*1664525+1013904223)>>>0;return rng/4294967296;});let maxPush=0,pushes=0,wallMax=0,wallPushes=0,maxSide=0,maxAcceleration=0,last=[];
const separate=school.separate;school.separate=function(surface){const before=this.fish.map(f=>[f.x,f.y]);separate.call(this,surface);this.fish.forEach((f,i)=>{if(!f.entry&&!f.exit&&f.mode==='swim'){const d=Math.hypot(f.x-before[i][0],f.y-before[i][1]);if(d>.01)pushes++;maxPush=Math.max(maxPush,d);}});};
const confine=school.confine;school.confine=function(f,surface,dt){const x=f.x,y=f.y;confine.call(this,f,surface,dt);if(f.id!==undefined&&!f.entry&&!f.exit&&f.mode==='swim'){const d=Math.hypot(f.x-x,f.y-y);wallMax=Math.max(wallMax,d);if(d>.01)wallPushes++;}};
for(let i=0;i<7200;i++){const before=school.fish.map(f=>({x:f.x,y:f.y,angle:f.angle,mode:f.mode,entry:!!f.entry}));school.step(1/60,62,.6);for(const f of school.fish)f.nextJump=Infinity;school.fish.forEach((f,k)=>{const b=before[k];if(b&&!b.entry&&!f.entry&&b.mode==='swim'&&f.mode==='swim'){const dx=f.x-b.x,dy=f.y-b.y,v=Math.hypot(dx,dy)*60;maxSide=Math.max(maxSide,Math.abs(-dx*Math.sin(f.angle)+dy*Math.cos(f.angle))*60);if(last[k]!==undefined)maxAcceleration=Math.max(maxAcceleration,Math.abs(v-last[k])*60);last[k]=v;}else last[k]=undefined;});}
assert.ok(maxPush<.01,'普通巡游不能靠瞬间推开鱼身避让');
assert.ok(wallMax<.01,'普通巡游不能在边界发生位置跳变');
assert.ok(maxSide<.01,'鱼应沿身体方向前进，不能横向平移');
assert.ok(maxAcceleration<=8.001,'推进速度应连续变化，不能突然加速或停顿');
console.log('连续巡游检查通过：双鱼模拟 120 秒，无碰撞推移、无边界跳变、无横向滑动，推进加速度不超过 8 px/s²。');


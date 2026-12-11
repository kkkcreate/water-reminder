const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../src/js/fish.js'),'utf8');
const scope={window:{},document:{getElementById:()=>null},Math};
vm.runInNewContext(source,scope);
const FishMotion=scope.window.FishMotion;
const snapshot=fish=>JSON.parse(JSON.stringify(fish));
const tracks=[];
// 固定随机种子，逐帧保留完整动作，便于原速、慢放和拖动比较。
for(const direction of [-1,1]){
 const fish=new FishMotion(()=>.5),frames=[];
 for(let i=0;i<240;i++){
  fish.time+=1/60;fish.phase+=8/60;
  fish.steer(i<35?0:direction*2.1,14,1/60);fish.updateSpine(1/60);
  frames.push(snapshot(fish));
 }
 tracks.push({name:direction<0?'左转弯身':'右转弯身',frames,center:true});
}
let seed=25;
const fish=new FishMotion(()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;}),frames=[];
for(let i=0;i<20000&&frames.length<240;i++){
 fish.step(1/60,58);
 if(frames.length||fish.mode==='burst'&&fish.noseExited)frames.push(snapshot(fish));
}
if(!frames.some(f=>f.mode==='jump')||!frames.some(f=>f.mode==='dive'))throw Error('预览缺少完整跃水阶段');
tracks.push({name:'出水、回落与入水',frames,center:false});
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>轻饮 · 游鱼动作预览</title>
<style>body{background:#edf3ee;color:#304b38;font:16px system-ui;max-width:1100px;margin:40px auto}main{display:flex;gap:20px}article{background:#fff8;border-radius:20px;padding:20px;flex:1}canvas{display:block;margin:12px auto}button,select{font:inherit;padding:8px;border:1px solid #9cb7a3;border-radius:8px;background:white;color:inherit}input{width:65%;vertical-align:middle}p{line-height:1.6}.hint{font-size:13px;color:#63796b}</style>
<h1>游鱼动作预览</h1><p>上方为悬浮球原始尺寸，下方放大两倍。可暂停、慢放或拖动检查身体弯曲与水面接触。</p>
<button id="toggle">暂停</button> <select id="speed"><option value="1">正常速度</option><option value="0.25">四分之一速度</option></select> <input id="scrub" type="range" min="0" max="239" value="0" aria-label="动画帧"><span id="time"></span><main></main>
<script>${source}</script><script>
const tracks=${JSON.stringify(tracks)};
const modes={swim:'游动',prepare:'准备',burst:'水下发力 / 逐段出水',jump:'空中回落',dive:'入水 / 阻力减速'};
for(const track of tracks){const el=document.createElement('article');el.innerHTML='<h2>'+track.name+'</h2><canvas width="124" height="124"></canvas><canvas width="248" height="248"></canvas><p class="hint"></p>';document.querySelector('main').append(el);track.el=el;}
let playing=true,cursor=0,last=0;
const toggle=document.querySelector('#toggle'),scrub=document.querySelector('#scrub');
toggle.onclick=()=>{playing=!playing;toggle.textContent=playing?'暂停':'播放';};
scrub.oninput=()=>{cursor=+scrub.value;playing=false;toggle.textContent='播放';};
function render(now){if(last&&playing)cursor=(cursor+Math.min(.05,(now-last)/1000)*60*+document.querySelector('#speed').value)%240;last=now;scrub.value=Math.floor(cursor);document.querySelector('#time').textContent=(cursor/60).toFixed(2)+' 秒';
for(const track of tracks){const frame=track.frames[Math.floor(cursor)];track.el.querySelector('.hint').textContent=modes[frame.mode];for(const canvas of track.el.querySelectorAll('canvas')){const ctx=canvas.getContext('2d'),scale=canvas.width/124;ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,124,124);ctx.save();ctx.beginPath();ctx.arc(62,62,60,0,Math.PI*2);ctx.clip();ctx.fillStyle='#e8f0ea';ctx.fillRect(0,0,124,124);ctx.fillStyle='#78ad90';ctx.fillRect(0,track.center?15:58,124,124);FishMotion.prototype.draw.call(track.center?{...frame,x:62,y:68,ripples:[],drops:[]}:frame,ctx);ctx.restore();}}
requestAnimationFrame(render);}requestAnimationFrame(render);
</script></html>`;
const output=path.join(__dirname,'../dist/ui-review/fish-motion-preview.html');
fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,html);
console.log(output);

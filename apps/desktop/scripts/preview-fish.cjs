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
const output=path.join(__dirname,'../../../dist/ui-review/fish-motion-preview.html');
fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,html);
console.log(output);
// 直接复用实际页面与脚本，演示数据只保存在预览页内存中。
const ballMarkup=fs.readFileSync(path.join(__dirname,'../src/floating-ball.html'),'utf8').match(/<body>([\s\S]*?)<script/)[1];
const sip=fs.readFileSync(path.join(__dirname,'../src/assets/miaomiao-sip.webp')).toString('base64');
const ballStyle=fs.readFileSync(path.join(__dirname,'../src/styles/floating-ball.css'),'utf8').replace('../assets/miaomiao-sip.webp','data:image/webp;base64,'+sip);
const ballScript=['companion.js','dialogue.js','floating-ball.js'].map(file=>fs.readFileSync(path.join(__dirname,'../src/js',file),'utf8')).join('\n');
const rainPreview=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>轻饮 · 下雨加水预览</title>
<style>${ballStyle}
html,body{width:100%;height:auto;min-height:100%;overflow:auto;background:#edf3ee;color:#304b38}body{display:block;max-width:720px;margin:40px auto;padding:0 24px}h1{font-size:26px}p{line-height:1.7}input,button{font:inherit;padding:8px 12px;border:1px solid #a8c3b0;border-radius:8px;color:inherit;background:white}input{width:110px}button{cursor:pointer}#stage{position:relative;width:226px;height:396px;display:grid;place-items:end center;margin:28px auto 420px;transform:scale(2);transform-origin:top center}#demo-status{font-size:14px}.controls{display:flex;align-items:center;gap:10px;flex-wrap:wrap}</style>
<h1>双击悬浮球，喵喵端杯喝水</h1><p>雨滴与水面同色，水位和百分比平缓上升。已有记录时水面缓缓上升，此时双击可叠加下雨，水量达到 20% 后第一条鱼入场，达到 50% 后第二条鱼入场；两条鱼可以自然靠近，按身体轮廓避让，交替跃水。满水后停止波浪，双击仍会增加饮水记录并播放端杯动作。放下杯子后，喵喵会告诉你今天的饮水进度。双击喵喵只查看进度，不加水。下方放大两倍，方便观察。</p>
<div class="controls"><label>每次加水 <input id="demo-amount" type="number" min="1" max="5000" value="200"> ml</label><button id="demo-replay">重播水面上涨</button><button id="demo-reset">恢复 50%</button><button id="demo-empty">从空球开始</button><button id="demo-delete">删除最近一次</button></div><div id="stage">${ballMarkup}</div><p id="demo-status">演示数据不会写入软件或账户。</p>
<script>
const demoDay=()=>new Date().toLocaleDateString('sv-SE');
const demo={settings:{goal:2000},goals:{[demoDay()]:2000},records:[{id:'demo',day:demoDay(),amount:1000}]};let listener;
const publish=()=>listener?.({payload:structuredClone(demo)});
window.__TAURI__={core:{invoke:async command=>{
 if(command==='add_floating_ball_water'){
  const field=document.querySelector('#demo-amount');if(!field.reportValidity())throw Error('请输入 1–5000 ml');
  const amount=Number(field.value);await new Promise(resolve=>setTimeout(resolve,120));
  demo.records.push({id:crypto.randomUUID(),day:demoDay(),amount});publish();
  document.querySelector('#demo-status').textContent='本次演示增加 '+amount+' ml，仅在预览页中生效。';
 }
 return structuredClone(demo);
}},event:{listen:async(name,fn)=>{listener=fn;}},window:{getCurrentWindow:()=>({startDragging:async()=>{}})}};
const reset=amount=>{demo.records=[{id:'demo',day:demoDay(),amount}];publish();};
document.querySelector('#demo-delete').onclick=()=>{demo.records.pop();publish();};document.querySelector('#demo-replay').onclick=()=>location.reload();document.querySelector('#demo-reset').onclick=()=>reset(1000);document.querySelector('#demo-empty').onclick=()=>reset(0);
</script><script>${ballScript}</script><script>${source}</script></html>`;
const rainOutput=path.join(path.dirname(output),'floating-ball-rain-preview.html');fs.writeFileSync(rainOutput,rainPreview);console.log(rainOutput);

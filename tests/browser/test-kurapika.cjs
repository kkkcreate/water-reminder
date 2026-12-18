const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = require('./client.cjs').client('desktop');
const output = path.resolve(__dirname, '../../dist/ui-review');
const csp = require('../../apps/desktop/src-tauri/tauri.conf.json').app.security.csp;

(async () => {
  fs.mkdirSync(output, {recursive:true});
  const browser = await chromium.launch({channel:require('./browser-channel.cjs'),headless:true,args:['--mute-audio']});
  try {
    const page = await browser.newPage({viewport:{width:650,height:440},deviceScaleFactor:2,reducedMotion:'reduce'});
    await require('./ball-summary.cjs')(page);
    const popupPage = page.frameLocator('#popup');
    const errors = [], clips = [];
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://desktop.test') return route.abort();
      const file = path.join(root, url.pathname);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({status:404});
      if (file.endsWith('.mp3')) clips.push(path.basename(file));
      return route.fulfill({path:file,headers:{'Content-Security-Policy':csp}});
    });
    await page.clock.setFixedTime(new Date(2026, 4, 15, 12, 0));
    await page.addInitScript(() => {
      if (window !== top) return;
      const events = {};
      window.dismissSummary = ()=>send('dismiss-ball-summary');
      window.moves=0;
      window.day = new Date().toLocaleDateString('sv-SE');
      window.fixture = {settings:{goal:2000},goals:{},records:[]};
      window.send = (name,payload) => events[name]({payload:structuredClone(payload)});
      window.setRole = (character,voice = true) => send('floating-ball-companion',{character,voice});
      window.publish = () => send('state-changed',fixture);
      window.plays = 0;
      window.stops = 0;
      const start = AudioBufferSourceNode.prototype.start, stop = AudioBufferSourceNode.prototype.stop;
      AudioBufferSourceNode.prototype.start = function(...args) { window.plays++; return start.apply(this,args); };
      AudioBufferSourceNode.prototype.stop = function(...args) { window.stops++; return stop.apply(this,args); };
      window.__TAURI__ = {
        window:{getCurrentWindow:()=>({startDragging:async()=>{window.moves++;}})},
        event:{listen:async (name,fn) => { events[name] = fn; }},
        core:{invoke:async (command,args) => {
          if (command === 'set_ball_summary') return sendSummary(args.content);
          if (command === 'move_floating_ball') { window.moves++;return; }
          if (command === 'floating_ball_dragging') return window.holding;

          if (command === 'floating_ball_companion') return {character:'kurapika',voice:true};
          if (command === 'add_floating_ball_water') {
            if (window.fail) throw Error('记录失败');
            fixture.records.push({id:String(fixture.records.length),amount:200,day,at:new Date().toISOString()});
          }
          return structuredClone(fixture);
        }}
      };
    });
    await page.goto('https://desktop.test/floating-ball.html');
    const character = page.getByRole('button',{name:/酷拉皮卡/});
    const ball = page.locator('#water-ball'), bubble = popupPage.locator('#drink-summary');
    const waitForSound = n => page.waitForFunction(count => window.plays === count,n);
    await character.waitFor();
    for (const name of ['miaomiao','kurapika']) {
      await page.evaluate(name=>setRole(name,false),name);
      for (const side of ['left','right','top']) {
        await page.evaluate(side=>{
          window.side=side;
          const rect=document.querySelector('.ball-stage').getBoundingClientRect();
          popup.style.left=(rect.left+({top:-22,left:-179,right:163})[side])+'px';
          popup.style.top=(rect.top-(side==='top'?148:0))+'px';
        },side);
        const before = await ball.boundingBox();
        await page.locator('#miaomiao').dblclick();
        await bubble.waitFor();
        const box = await bubble.boundingBox();
        assert.deepEqual(await ball.boundingBox(),before);
        const deco = await bubble.locator(name==='miaomiao'?'.kitty':'.crest').boundingBox();
        const head = await page.locator('#miaomiao').boundingBox();
        assert.ok(deco.y>=0 && box.x>=0 && box.x+box.width<=page.viewportSize().width);
        if (side==='left') assert.ok(box.x+box.width+10<=head.x);
        if (side==='right') assert.ok(box.x>=head.x+head.width);
        if (side==='top') assert.ok(box.y+box.height<=head.y);
        await page.screenshot({path:path.join(output,name+'-'+side+'.png'),omitBackground:true});
        await bubble.getByRole('button').click();
        await page.waitForFunction(()=>popup.hidden);
        assert.deepEqual(await ball.boundingBox(),before);
      }
    }
    // 记录每次隐藏和重新打开，避免只检查拖动结束时的最终画面。
    await character.dblclick();
    await bubble.waitFor();
    await page.evaluate(()=>{
      window.flashes=0;
      const observer=new MutationObserver(changes=>{window.flashes+=changes.length;});
      for (const element of [popup,popup.contentDocument.querySelector('#drink-summary')])
        observer.observe(element,{attributes:true,attributeFilter:['hidden']});
    });
    await character.dblclick();
    await page.evaluate(()=>{publish();publish();});
    const lines=await bubble.allTextContents();
    for (const mac of [true,false]) {
      const before=await page.evaluate(mac=>{window.qingyinMacDrag=mac;window.holding=true;return moves;},mac);
      const rect=await ball.boundingBox();
      await page.mouse.move(rect.x+42,rect.y+38);
      await page.mouse.down();
      await page.mouse.move(rect.x+64,rect.y+24,{steps:4});
      await page.waitForFunction(n=>moves>n,before);
      for (const side of ['left','right','top']) {
        await page.evaluate(side=>popupEvents['ball-summary-side']({payload:side}),side);
        assert.equal(await popupPage.locator('body').getAttribute('data-summary'),side);
      }
      await page.waitForTimeout(5200);
      assert.ok(await bubble.isVisible());
      assert.deepEqual(await bubble.allTextContents(),lines);
      await page.mouse.up();
      await page.evaluate(()=>{window.holding=false;});
      await page.waitForTimeout(250);
      assert.ok(await bubble.isVisible());
    }
    assert.equal(await page.evaluate(()=>flashes),0);
    await page.waitForFunction(()=>popup.hidden,null,{timeout:6500});
    await page.reload();
    await character.waitFor();
    await character.dblclick();
    await waitForSound(1);
    assert.match(clips.at(-1),/^start-[1-4]\.mp3$/);
    assert.equal(await popupPage.locator('#drink-total').textContent(),'今日 0 ml　还差 2000 ml');
    const dialogue = ['又要核对一遍？','放心，数字没变。','……你在看我的杯子？','这样啊。那就换你监督我。'];
    for (const [i,line] of dialogue.entries()) {
      await character.dblclick();
      await waitForSound(i+2);
      await page.evaluate(()=>{publish();publish();});
      assert.equal(await popupPage.locator('#drink-remaining').textContent(),line);
      assert.equal(clips.at(-1),'again-'+(i+1)+'.mp3');
      assert.equal(await page.evaluate(()=>window.stops),i+1);
    }
    assert.equal(await page.evaluate(()=>fixture.records.length),0);
    await page.evaluate(()=>setRole('kurapika',false));
    assert.equal(await page.evaluate(()=>window.stops),5);
    await ball.dblclick();
    await page.waitForFunction(()=>fixture.records.length===1);
    assert.equal(await popupPage.locator('#drink-amount').textContent(),'这杯 200 ml');
    assert.equal(await page.evaluate(()=>window.plays),5);
    await page.evaluate(()=>setRole('miaomiao',false));
    assert.ok(await bubble.isHidden());
    await page.locator('#miaomiao').dblclick();
    assert.match(await popupPage.locator('#drink-remaining').textContent(),/刚才那杯|一杯一杯/);
    await page.evaluate(()=>{setRole('kurapika');window.fail=true;});
    await ball.dblclick();
    assert.ok(await bubble.isHidden());
    assert.equal(clips.length,5);
    await page.evaluate(()=>{window.fail=false;});
    await page.emulateMedia({reducedMotion:'no-preference'});
    await ball.dblclick();
    await page.waitForFunction(()=>document.querySelector('#miaomiao').style.backgroundPosition==='100% 100%');
    assert.ok(await bubble.isHidden());
    await page.screenshot({path:path.join(output,'kurapika-sip.png'),omitBackground:true});
    await waitForSound(6);
    assert.match(clips.at(-1),/^drink-[1-4]\.mp3$/);
    assert.deepEqual(await bubble.locator('p').allTextContents().then(lines=>lines.slice(0,2)),['这杯 200 ml','今日 400 ml　还差 1600 ml']);
    await page.screenshot({path:path.join(output,'kurapika.png'),omitBackground:true});
    await page.keyboard.press('Escape');
    assert.ok(await bubble.isHidden());
    assert.equal(await page.evaluate(()=>window.stops),6);
    await character.dblclick();
    await waitForSound(7);
    await page.evaluate(()=>{fixture.account={user:{id:42}};fixture.records=[];publish();});
    assert.ok(await bubble.isHidden());
    assert.equal(await page.evaluate(()=>window.stops),7);

    await page.evaluate(()=>setRole('miaomiao'));
    const cat = page.getByRole('button',{name:/喵喵/});
    await cat.dblclick();
    await waitForSound(8);
    assert.match(clips.at(-1),/^start-[12]\.mp3$/);
    for (const [i,line] of ['喵？你在叫我吗？','耳朵好痒呀，嘻嘻。'].entries()) {
      await cat.dblclick();
      await waitForSound(i+9);
      await page.evaluate(()=>{publish();publish();});
      assert.equal(await popupPage.locator('#drink-remaining').textContent(),line);
      assert.equal(clips.at(-1),'again-'+(i+1)+'.mp3');
    }
    assert.equal(await page.evaluate(()=>fixture.records.length),0);
    await page.evaluate(()=>setRole('miaomiao',false));
    assert.equal(await page.evaluate(()=>window.stops),10);

    // 两位角色的台词和音频编号要一一对应，所有中文气泡都不得溢出。
    const checkLines = async (name,count,late) => page.evaluate(({name,count,late}) => {
      const role = name === 'miaomiao' ? miaomiao : kurapika;
      setRole(name,false);
      const recent = {id:'now',at:new Date().toISOString()};
      const old = {id:'old',at:new Date(Date.now()-92*60000).toISOString()};
      const situations = late ? {late:[100,null,recent]} : {
        start:[0,null,null], first:[200,recent,recent], drink:[400,recent,recent],
        progress:[200,null,recent], pause:[200,null,old], goal:[2000,recent,recent], extra:[2200,recent,recent]
      };
      const result = {};
      for (const [scene,[amount,current,last]] of Object.entries(situations)) {
        role.reset();
        result[scene] = [];
        for (let i=0;i<count;i++) {
          const now = Date.now()+i*(late?1500:12000);
          const item = role.select({today:scene==='drink'?[old,recent]:last?[last]:[],amount,goal:2000},current,last,now);
          const p = popup.contentDocument.getElementById('drink-remaining');
          popup.hidden = false;
          popup.contentDocument.body.dataset.character = name;
          p.textContent = item.text;
          popup.contentDocument.getElementById('drink-summary').hidden = false;
          if (p.scrollWidth > p.clientWidth+1) throw Error('台词溢出 '+item.text);
          result[scene].push(item.url);
        }
      }
      return result;
    },{name,count,late});
    const allFiles = [];
    for (const [name,count] of [['kurapika',4],['miaomiao',2]]) {
      await page.clock.setFixedTime(new Date(2026,4,15,12,0));
      const scenes = await checkLines(name,count,false);
      await page.clock.setFixedTime(new Date(2026,4,15,23,0));
      Object.assign(scenes, await checkLines(name,count,true));
      for (const [key,files] of Object.entries(scenes)) {
        assert.deepEqual(files.sort(),Array.from({length:count},(_,i)=>'assets/'+name+'/'+key+'-'+(i+1)+'.mp3'));
      }
      const files = fs.readdirSync(path.join(root,'assets',name)).filter(file=>file.endsWith('.mp3'));
      assert.equal(files.length,9*count);
      allFiles.push(...files.map(file=>'assets/'+name+'/'+file));
    }
    await page.evaluate(async files => {
      const audio = new AudioContext();
      for (const file of files) {
        const response = await fetch(file);
        const clip = await audio.decodeAudioData(await response.arrayBuffer());
        if (clip.duration < 1 || clip.duration > 8 || !clip.getChannelData(0).some(n=>Math.abs(n)>.1)) throw Error('语音异常 '+file);
      }
      await audio.close();
    },allFiles);

    // 当天反复切换、切换账户和重新启动不能让随机角色变化。跨本地午夜再抽一次。
    await page.evaluate(()=>{Math.random=()=>.99;setRole('random',false);});
    assert.ok(await character.isVisible());
    await page.evaluate(()=>{
      Math.random=()=>.01;
      setRole('miaomiao',false);setRole('random',false);
      fixture.account=null;publish();
    });
    assert.ok(await character.isVisible());
    await page.reload();
    await page.evaluate(()=>{Math.random=()=>.01;setRole('random',false);});
    assert.ok(await character.isVisible());
    await page.clock.setFixedTime(new Date(2026,4,16,0,1));
    await page.evaluate(()=>publish());
    assert.ok(await cat.isVisible());
    await page.evaluate(()=>{Math.random=()=>.99;setRole('random',true);publish();});
    await cat.dblclick();
    await waitForSound(1);
    assert.equal(clips.at(-1),'late-1.mp3');
    assert.equal(await popupPage.locator('#drink-remaining').textContent(),'还没睡呀？我陪你。');
    assert.deepEqual(errors,[]);
    console.log('两位角色验证通过，覆盖每日随机、跨天及重启、端杯、连续双击、共用静音、跨账户停止和 54 段配音解码。');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});

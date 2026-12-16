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
    const page = await browser.newPage({viewport:{width:226,height:396},deviceScaleFactor:2,reducedMotion:'reduce'});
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
      const events = {};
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
        event:{listen:async (name,fn) => { events[name] = fn; }},
        core:{invoke:async command => {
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
    const ball = page.locator('#water-ball'), bubble = page.locator('#drink-summary');
    const waitForSound = n => page.waitForFunction(count => window.plays === count,n);
    await character.waitFor();
    await character.dblclick();
    await waitForSound(1);
    assert.match(clips.at(-1),/^start-[1-4]\.mp3$/);
    assert.equal(await page.locator('#drink-total').textContent(),'今日 0 ml　还差 2000 ml');
    const dialogue = ['又要核对一遍？','放心，数字没变。','……你在看我的杯子？','这样啊。那就换你监督我。'];
    for (const [i,line] of dialogue.entries()) {
      await character.dblclick();
      await waitForSound(i+2);
      await page.evaluate(()=>{publish();publish();});
      assert.equal(await page.locator('#drink-remaining').textContent(),line);
      assert.equal(clips.at(-1),'again-'+(i+1)+'.mp3');
      assert.equal(await page.evaluate(()=>window.stops),i+1);
    }
    assert.equal(await page.evaluate(()=>fixture.records.length),0);
    await page.evaluate(()=>setRole('kurapika',false));
    assert.equal(await page.evaluate(()=>window.stops),5);
    await ball.dblclick();
    await page.waitForFunction(()=>fixture.records.length===1);
    assert.equal(await page.locator('#drink-amount').textContent(),'这杯 200 ml');
    assert.equal(await page.evaluate(()=>window.plays),5);
    await page.evaluate(()=>setRole('miaomiao'));
    assert.ok(await bubble.isHidden());
    await page.locator('#miaomiao').dblclick();
    assert.match(await page.locator('#drink-remaining').textContent(),/喵/);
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

    // 九个场景均须能由真实状态触发，四句轮换不能因刷新状态而重复或跳号。
    const checkLines = async late => page.evaluate(late => {
      const recent = {id:'now',at:new Date().toISOString()};
      const old = {id:'old',at:new Date(Date.now()-92*60000).toISOString()};
      const situations = late ? {late:[100,null,recent]} : {
        start:[0,null,null], first:[200,recent,recent], drink:[400,recent,recent],
        progress:[200,null,recent], pause:[200,null,old], goal:[2000,recent,recent], extra:[2200,recent,recent]
      };
      const result = {};
      for (const [scene,[amount,current,last]] of Object.entries(situations)) {
        kurapika.reset();
        result[scene] = [];
        for (let i=0;i<4;i++) {
          const now = Date.now()+i*(late?1500:12000);
          const item = kurapika.select({today:scene==='drink'?[old,recent]:last?[last]:[],amount,goal:2000},current,last,now);
          const p = document.getElementById('drink-remaining');
          p.textContent = item.text;
          document.getElementById('drink-summary').hidden = false;
          if (p.scrollWidth > p.clientWidth+1) throw Error('台词溢出 '+item.text);
          result[scene].push(item.url);
        }
      }
      return result;
    },late);
    const scenes = await checkLines(false);
    await page.clock.setFixedTime(new Date(2026, 4, 15, 23, 0));
    Object.assign(scenes, await checkLines(true));
    for (const [key,files] of Object.entries(scenes)) {
      assert.deepEqual(files.sort(),[1,2,3,4].map(i=>'assets/kurapika/'+key+'-'+i+'.mp3'));
    }
    const files = fs.readdirSync(path.join(root,'assets/kurapika')).filter(file=>file.endsWith('.mp3'));
    assert.equal(files.length,36);
    await page.evaluate(async files => {
      const audio = new AudioContext();
      for (const file of files) {
        const response = await fetch('assets/kurapika/'+file);
        const clip = await audio.decodeAudioData(await response.arrayBuffer());
        if (clip.duration < 1 || clip.duration > 8 || !clip.getChannelData(0).some(n=>Math.abs(n)>.1)) throw Error('语音异常 '+file);
      }
      await audio.close();
    },files);
    assert.deepEqual(errors,[]);
    console.log('酷拉皮卡验证通过，覆盖角色切换、端杯、连续双击、静音、跨账户停止、九组气泡及 36 段离线配音解码。');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});

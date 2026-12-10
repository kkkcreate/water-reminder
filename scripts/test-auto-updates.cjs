const {chromium}=require('playwright');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const root=path.resolve(__dirname,'../src');
 const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://localhost').pathname,file=path.join(root,name==='/'?'index.html':name);if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.png')?'image/png':'text/html');res.end(fs.readFileSync(file));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  async function open(automatic,fail=false){
   const page=await browser.newPage();await page.clock.install();
   await page.addInitScript(({automatic,fail})=>{
    if(localStorage.getItem('auto-update-test')===null)localStorage.setItem('auto-update-test',String(automatic));
    window.counts={checks:0,downloads:0,installs:0,saves:0};window.checkFailure=fail;window.saveFailure=false;
    const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
    const data={version:1,revision:0,settings:{goal:2000,interval:60,enabled:true,placement:'center',start:'08:00',end:'22:00',stopAtGoal:true,autoStart:false,closeAction:'tray',quickAmounts:[450,500]},goals:{[day]:2000},records:[],account:null,runtime:{}};
    let ready=false;window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(command,args)=>{
     if(command==='get_state')return data;
     if(command==='cloud_action')return args.action==='providers'?{github:false}:data;
     if(command==='update_status')return {automatic:localStorage.getItem('auto-update-test')==='true',currentVersion:'3.4.0',ready,busy:false};
     if(command==='set_automatic_updates'){if(window.saveFailure)throw '设置写入失败';window.counts.saves++;localStorage.setItem('auto-update-test',String(args.enabled));return args.enabled;}
     if(command==='check_update'){window.counts.checks++;if(window.checkFailure)throw '测试网络故障';return {currentVersion:'3.4.0',available:true,ready:false,latest:{version:'3.4.1',publishedAt:'2026-12-10T00:00:00Z',notes:'测试更新',url:'https://github.com/kkkcreate/water-reminder/releases/download/v3.4.1/qingyin-3.4.1-windows-x64.msi',size:1000}};}
     if(command==='download_update'){window.counts.downloads++;ready=true;return;}
     if(command==='install_update'){window.counts.installs++;return;}
     if(command==='save_settings'){data.settings=args.value;return data;}
     throw Error(command);
    }}};
   },{automatic,fail});
   await page.goto(base);await page.locator('.quick-buttons').waitFor();await page.waitForFunction(()=>releaseState.preferenceReady);return page;
  }
  const enabled=await open(true);await enabled.locator('nav [data-page="stats"]').click();await enabled.clock.runFor(16000);await enabled.locator('#update-dialog').waitFor();assert.equal(await enabled.locator('#page-title').textContent(),'饮水趋势');assert.deepEqual(await enabled.evaluate(()=>counts),{checks:1,downloads:0,installs:0,saves:0});assert.match(await enabled.locator('.update-changes').textContent(),/测试更新/);
  await enabled.locator('#update-later').click();await enabled.evaluate(()=>runAutomaticUpdate(true));assert.equal(await enabled.locator('#update-dialog').count(),0);assert.equal(await enabled.evaluate(()=>counts.downloads),0);
  await enabled.locator('nav [data-page="download"]').click();await enabled.locator('#check-update').click();await enabled.locator('#update-dialog').waitFor();await enabled.locator('#update-download-confirm').click();await enabled.locator('#update-ready').waitFor();assert.equal(await enabled.evaluate(()=>counts.downloads),1);assert.equal(await enabled.evaluate(()=>counts.installs),0);
  await enabled.locator('#update-ready').click();assert.equal(await enabled.evaluate(()=>counts.installs),1);assert.equal(await enabled.locator('dialog[open]').count(),0);
  await enabled.locator('nav [data-page="settings"]').click();await enabled.locator('[data-auto-update]').uncheck();await enabled.waitForFunction(()=>localStorage.getItem('auto-update-test')==='false');await enabled.reload();await enabled.waitForFunction(()=>releaseState.preferenceReady);await enabled.clock.runFor(16000);assert.equal(await enabled.evaluate(()=>counts.checks),0);await enabled.locator('nav [data-page="settings"]').click();assert.equal(await enabled.locator('[data-auto-update]').isChecked(),false);
  await enabled.locator('[data-auto-update]').check();await enabled.locator('#update-dialog').waitFor();assert.deepEqual(await enabled.evaluate(()=>counts),{checks:1,downloads:0,installs:0,saves:1});await enabled.locator('#update-download-confirm').click();await enabled.locator('#update-ready').waitFor();
  await enabled.evaluate(()=>window.saveFailure=true);await enabled.locator('[data-auto-update]').click();await enabled.waitForFunction(()=>!releaseState.preferenceSaving);assert.equal(await enabled.locator('[data-auto-update]').isChecked(),true);assert.equal(await enabled.evaluate(()=>localStorage.getItem('auto-update-test')),'true');
  const disabled=await open(false);await disabled.clock.runFor(16000);assert.equal(await disabled.evaluate(()=>counts.checks),0);await disabled.locator('nav [data-page="download"]').click();await disabled.locator('#update-dialog').waitFor();assert.equal(await disabled.evaluate(()=>counts.downloads),0);await disabled.keyboard.press('Escape');assert.equal(await disabled.locator('#update-dialog').count(),0);await disabled.locator('#download-update').click();await disabled.locator('#update-download-confirm').click();await disabled.locator('#install-update').waitFor();assert.equal(await disabled.evaluate(()=>counts.installs),0);
  const offline=await open(true,true);await offline.clock.runFor(16000);assert.equal(await offline.evaluate(()=>counts.checks),1);assert.equal(await offline.locator('dialog[open]').count(),0);assert.equal(await offline.locator('#toast.show').count(),0);assert.equal(await offline.locator('#page-title').textContent(),'今日饮水');await offline.evaluate(()=>window.checkFailure=false);await offline.clock.fastForward(61*60*1000);await offline.locator('#update-dialog').waitFor();assert.equal(await offline.evaluate(()=>counts.downloads),0);await offline.locator('#update-download-confirm').click();await offline.locator('#update-ready').waitFor();assert.equal(await offline.evaluate(()=>counts.downloads),1);
  console.log('自动更新验证通过：启动仅检查、弹窗展示更新点、稍后与 Escape 不下载、同版本延后提醒、手动检查可重新确认、确认才下载、重启才安装、开关持久保存、关闭后不后台联网、保存失败回滚、断网安静重试。');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});

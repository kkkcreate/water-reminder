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
    window.counts={checks:0,downloads:0,installs:0,saves:0};window.checkFailure=fail;window.saveFailure=false;window.downloadFailure=false;window.holdCheck=false;window.holdDownload=false;
    const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
    const data={version:1,revision:0,settings:{goal:2000,interval:60,enabled:true,placement:'center',start:'08:00',end:'22:00',stopAtGoal:true,autoStart:false,closeAction:'tray',quickAmounts:[450,500]},goals:{[day]:2000},records:[],account:null,runtime:{}};
    let ready=false;window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(command,args)=>{
     if(command==='get_state')return data;
     if(command==='cloud_action')return args.action==='providers'?{github:false}:data;
     if(command==='update_status')return {automatic:localStorage.getItem('auto-update-test')==='true',currentVersion:'3.4.0',ready,busy:false};
     if(command==='set_automatic_updates'){if(window.saveFailure)throw '设置写入失败';window.counts.saves++;localStorage.setItem('auto-update-test',String(args.enabled));return args.enabled;}
     if(command==='check_update'){window.counts.checks++;if(window.holdCheck)await new Promise(resolve=>window.finishCheck=resolve);if(window.checkFailure)throw '测试网络故障';return {currentVersion:'3.4.0',available:true,ready,latest:{version:'3.4.1',publishedAt:'2026-12-10T00:00:00Z',notes:'测试更新',url:'https://github.com/kkkcreate/water-reminder/releases/download/v3.4.1/qingyin-3.4.1-windows-x64.msi',size:1000}};}
     if(command==='download_update'){window.counts.downloads++;if(window.holdDownload)await new Promise(resolve=>window.finishDownload=resolve);if(window.downloadFailure)throw '版本服务暂不可用';ready=true;return;}
     if(command==='install_update'){window.counts.installs++;return;}
     if(command==='save_settings'){data.settings=args.value;return data;}
     throw Error(command);
    }}};
   },{automatic,fail});
   await page.goto(base);await page.locator('.quick-buttons').waitFor();await page.waitForFunction(()=>releaseState.preferenceReady);return page;
  }
  const enabled=await open(true);await enabled.locator('nav [data-page="stats"]').click();await enabled.clock.runFor(16000);await enabled.locator('#update-ready').waitFor();assert.equal(await enabled.locator('#page-title').textContent(),'饮水趋势');assert.deepEqual(await enabled.evaluate(()=>counts),{checks:1,downloads:1,installs:0,saves:0});assert.equal(await enabled.locator('dialog[open]').count(),0);
  await enabled.locator('#update-ready').click();assert.equal(await enabled.evaluate(()=>counts.installs),1);assert.equal(await enabled.locator('dialog[open]').count(),0);
  await enabled.locator('nav [data-page="settings"]').click();await enabled.locator('[data-auto-update]').uncheck();await enabled.waitForFunction(()=>localStorage.getItem('auto-update-test')==='false');await enabled.reload();await enabled.waitForFunction(()=>releaseState.preferenceReady);await enabled.clock.runFor(16000);assert.equal(await enabled.evaluate(()=>counts.checks),0);await enabled.locator('nav [data-page="settings"]').click();assert.equal(await enabled.locator('[data-auto-update]').isChecked(),false);
  await enabled.locator('[data-auto-update]').check();await enabled.locator('#update-ready').waitFor();assert.deepEqual(await enabled.evaluate(()=>counts),{checks:1,downloads:1,installs:0,saves:1});
  await enabled.evaluate(()=>window.saveFailure=true);await enabled.locator('[data-auto-update]').click();await enabled.waitForFunction(()=>!releaseState.preferenceSaving);assert.equal(await enabled.locator('[data-auto-update]').isChecked(),true);assert.equal(await enabled.evaluate(()=>localStorage.getItem('auto-update-test')),'true');
  const disabled=await open(false);await disabled.clock.runFor(16000);assert.equal(await disabled.evaluate(()=>counts.checks),0);await disabled.locator('nav [data-page="download"]').click();await disabled.locator('#download-update').waitFor();assert.equal(await disabled.evaluate(()=>counts.downloads),0);await disabled.locator('#download-update').click();await disabled.locator('#install-update').waitFor();assert.equal(await disabled.evaluate(()=>counts.installs),0);
  const offline=await open(true,true);await offline.clock.runFor(16000);assert.equal(await offline.evaluate(()=>counts.checks),1);assert.equal(await offline.locator('dialog[open]').count(),0);assert.equal(await offline.locator('#toast.show').count(),0);assert.equal(await offline.locator('#page-title').textContent(),'今日饮水');await offline.evaluate(()=>window.checkFailure=false);await offline.clock.fastForward(61*60*1000);await offline.locator('#update-ready').waitFor();assert.equal(await offline.evaluate(()=>counts.downloads),1);
  const quiet=await open(true,true);await quiet.clock.runFor(16000);await quiet.locator('nav [data-page="download"]').click();assert.equal(await quiet.locator('.release-error').count(),0,'自动检查的错误不能带到更新页');assert.equal(await quiet.locator('#update-progress').isVisible(),false);assert.equal(await quiet.locator('#check-update').textContent(),'检查更新');
  await quiet.locator('#check-update').click();await quiet.getByText('测试网络故障',{exact:true}).waitFor();await quiet.evaluate(()=>runAutomaticUpdate(true));assert.equal(await quiet.locator('.release-error').count(),0,'后台重试不得重复显示错误');
  await quiet.evaluate(()=>{checkFailure=false;downloadFailure=true;});await quiet.evaluate(()=>runAutomaticUpdate(true));assert.equal(await quiet.locator('.release-error').count(),0);assert.equal(await quiet.locator('#toast.show').count(),0);assert.equal(await quiet.locator('#update-ready').isVisible(),false);assert.equal(await quiet.locator('#download-update').textContent(),'下载更新');
  await quiet.evaluate(()=>{downloadFailure=false;});await quiet.clock.fastForward(61*60*1000);await quiet.locator('#install-update').waitFor();assert.equal(await quiet.locator('.release-error').count(),0);
  for(const phase of ['check','download']){
   const concurrent=await open(true);await concurrent.evaluate(phase=>{window[phase==='check'?'holdCheck':'holdDownload']=true;runAutomaticUpdate(true);},phase);await concurrent.waitForFunction(phase=>typeof window[phase==='check'?'finishCheck':'finishDownload']==='function',phase);await concurrent.locator('nav [data-page="download"]').click();assert.equal(await concurrent.locator('#update-progress').isVisible(),false,'后台下载不显示进度');assert.equal(await concurrent.locator('#check-update').isEnabled(),true);
   await concurrent.locator('#check-update').click();assert.equal(await concurrent.locator('#check-update').isDisabled(),true);if(phase==='download')assert.equal(await concurrent.locator('#update-progress').isVisible(),true,'主动检查应接管现有下载进度');
   await concurrent.evaluate(()=>{checkRelease();downloadRelease();});await concurrent.evaluate(phase=>{window[phase==='check'?'holdCheck':'holdDownload']=false;window[phase==='check'?'finishCheck':'finishDownload']();},phase);await concurrent.locator('#install-update').waitFor();assert.deepEqual(await concurrent.evaluate(()=>counts),{checks:1,downloads:1,installs:0,saves:0},'并发点击共用同一次检查和下载');
  }
  const opening=await open(true,true);await opening.evaluate(()=>{holdCheck=true;});await opening.locator('nav [data-page="download"]').click();await opening.waitForFunction(()=>typeof finishCheck==='function');await opening.locator('#check-update').click();await opening.evaluate(()=>{holdCheck=false;finishCheck();});await opening.getByText('测试网络故障',{exact:true}).waitFor();assert.equal(await opening.evaluate(()=>counts.checks),1,'进入页面的查询与手动点击也必须合并');
  const joinedFailure=await open(true);await joinedFailure.evaluate(()=>{holdDownload=true;downloadFailure=true;runAutomaticUpdate(true);});await joinedFailure.waitForFunction(()=>typeof finishDownload==='function');await joinedFailure.locator('nav [data-page="download"]').click();await joinedFailure.locator('#check-update').click();await joinedFailure.evaluate(()=>{holdDownload=false;finishDownload();});await joinedFailure.getByText('版本服务暂不可用',{exact:true}).waitFor();assert.equal(await joinedFailure.evaluate(()=>counts.downloads),1);assert.equal(await joinedFailure.locator('#install-update').count(),0);
  console.log('自动更新验证通过：启动后台检查和下载、就绪后保持当前页面、点击重启更新后安装、开关持久保存、关闭后不后台联网、手动更新保留、保存失败回滚、断网安静重试、后台错误与进度隐藏、手动接管进度、并发检查和下载去重、打开页面时并发检查。');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});

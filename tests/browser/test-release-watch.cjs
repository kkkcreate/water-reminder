const {clientForRequest}=require('./client.cjs');
const {chromium}=require('playwright');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const installed=require('../../apps/web/package.json').version;
 const parts=installed.split('.').map(Number),next=[parts[0],parts[1],parts[2]+1].join('.'),later=[parts[0],parts[1],parts[2]+2].join('.');
 let published=installed,broken=false,requests=0;const pending=new Set();
 function reply(res,status,data){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(data?JSON.stringify(data):'');}
 function publish(version){published=version;for(const item of pending){reply(item.res,200,{version});pending.delete(item);}}
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/api/releases/watch'){
   requests++;if(broken)return reply(res,503,{error:'测试断网'});
   if(url.searchParams.get('version')!==published)return reply(res,200,{version:published});
   const item={res};pending.add(item);res.on('close',()=>pending.delete(item));return;
  }
  if(url.pathname==='/api/auth/providers')return reply(res,200,{github:false});
  if(url.pathname.startsWith('/api/'))return reply(res,401,{error:'未登录'});
  const root=clientForRequest(req),file=path.join(root,url.pathname==='/'?'index.html':url.pathname);
  if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.png')?'image/png':'text/html');res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.launch({channel:require('./browser-channel.cjs'),headless:true});
 try{
  const web=await browser.newPage(),errors=[];web.on('pageerror',e=>errors.push(e.message));
  await web.goto(base);await web.locator('.quick-buttons').waitFor();
  await web.evaluate(()=>{$('add-dialog').showModal();$('record-amount').value='321';});
  await web.waitForTimeout(100);assert.ok(pending.size>0,'网页应主动订阅通知');
  publish(next);await web.waitForFunction(version=>document.querySelector('#update-ready').textContent.includes(version),next);
  assert.equal(await web.locator('#record-amount').inputValue(),'321');assert.equal(await web.locator('#add-dialog').evaluate(el=>el.open),true,'通知不能关闭编辑窗口');
  await web.locator('#cancel-add').click();await web.locator('nav [data-page="stats"]').click();assert.equal(await web.locator('#update-ready').isVisible(),true,'切换页面后提示仍保留');
  await web.setViewportSize({width:390,height:844});await web.screenshot({path:path.resolve('dist/ui-review/release-notification-mobile.png')});
  assert.equal(await web.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'手机提示不能撑破页面');
  await Promise.all([web.waitForEvent('domcontentloaded'),web.locator('#update-ready').click()]);await web.waitForFunction(version=>document.querySelector('#update-ready').textContent.includes(version),next);
  assert.equal(await web.locator('#page-title').textContent(),'饮水趋势');
  broken=true;for(const item of pending){reply(item.res,503,{error:'测试断网'});pending.delete(item);}
  await web.waitForTimeout(1200);assert.equal(await web.locator('#toast.show').count(),0);
  broken=false;publish(later);await web.evaluate(()=>dispatchEvent(new Event('online')));await web.waitForFunction(version=>document.querySelector('#update-ready').textContent.includes(version),later);
  assert.ok(requests<15,'断线不能出现忙循环');assert.deepEqual(errors,[]);
  async function desktop(automatic){
   const page=await browser.newPage();await page.addInitScript(({automatic,installed})=>{
    const day=new Date().toLocaleDateString('sv-SE'),data={version:1,revision:0,settings:{goal:2000,interval:60,enabled:true,placement:'center',start:'08:00',end:'22:00',stopAtGoal:true,quickAmounts:[450,500]},records:[],goals:{},account:null,runtime:{}};
    window.counts={checks:0,downloads:0,installs:0};window.readyVersion='';window.checkedVersion='';window.downloadedVersions=[];window.installedVersions=[];window.holdDownload=false;window.checkFailure=false;window.latestVersion=installed;window.pushVersion=version=>{latestVersion=version;window.notification?.(version);};
    window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(command,args)=>{
     if(command==='get_state')return data;
     if(command==='cloud_action')return {github:false};
     if(command==='update_status')return {automatic,currentVersion:installed,ready:false};
     if(command==='watch_release'){if(args.version!==latestVersion)return latestVersion;return new Promise(resolve=>window.notification=resolve);}
     if(command==='check_update'){counts.checks++;if(checkFailure)throw '测试网络故障';checkedVersion=latestVersion;if(readyVersion!==latestVersion)readyVersion='';return {currentVersion:installed,available:true,ready:readyVersion===latestVersion,latest:{version:latestVersion,publishedAt:new Date().toISOString(),size:1000}};}
     if(command==='download_update'){counts.downloads++;const target=checkedVersion;downloadedVersions.push(target);if(holdDownload)await new Promise(resolve=>window.finishDownload=resolve);readyVersion=target;return;}
     if(command==='install_update'){counts.installs++;installedVersions.push(readyVersion);return;}
     throw Error(command);
    }}};
   },{automatic,installed});
   await page.setExtraHTTPHeaders({'x-qingyin-test-client':'desktop'});await page.goto(base);
   // 首次使用的账户可能没有历史目标，首页仍须显示偏好设置中的目标并启动版本订阅。
   assert.equal(await page.locator('.ring-inner small').textContent(),'目标 2,000 ml');
   await page.waitForFunction(()=>typeof notification==='function');return page;
  }
  const latestLabel=page=>page.locator('.release-versions>div').filter({has:page.getByText('最新版本',{exact:true})}).locator('strong');
  async function expectLatest(page,version){await latestLabel(page).filter({hasText:'v'+version}).waitFor();assert.equal(await latestLabel(page).textContent(),'v'+version);}
  const enabled=await desktop(true);await enabled.locator('nav [data-page="stats"]').click();
  await enabled.evaluate(version=>{nextAutoCheck=Date.now()+6*60*60*1000;pushVersion(version);},next);
  await enabled.waitForFunction(()=>releaseState.ready);assert.deepEqual(await enabled.evaluate(()=>counts),{checks:1,downloads:1,installs:0});
  assert.equal(await enabled.locator('#page-title').textContent(),'饮水趋势');assert.equal(await enabled.locator('#update-ready').textContent(),'重启并更新');
  await enabled.waitForTimeout(1200);await enabled.evaluate(version=>pushVersion(version),next);await enabled.waitForTimeout(100);assert.equal(await enabled.evaluate(()=>counts.checks),1);
  await enabled.evaluate(version=>pushVersion(version),later);await enabled.waitForFunction(version=>releaseState.ready&&releaseState.latest.version===version,later);assert.deepEqual(await enabled.evaluate(()=>downloadedVersions),[next,later]);
  await enabled.evaluate(version=>window.notification?.(version),next);await enabled.waitForTimeout(1200);assert.equal(await enabled.evaluate(()=>notifiedRelease),later,'较旧通知不能回退更新目标');
  await enabled.evaluate(()=>checkRelease());assert.equal(await enabled.evaluate(()=>releaseState.ready),true);assert.equal(await enabled.evaluate(()=>counts.downloads),2,'再次检查同版本不能重复下载');
  const newest=later.split('.').map(Number);newest[2]++;const finalVersion=newest.join('.');await enabled.evaluate(version=>{latestVersion=version;},finalVersion);
  await enabled.locator('#update-ready').click();await enabled.waitForFunction(()=>counts.installs===1);assert.deepEqual(await enabled.evaluate(()=>installedVersions),[finalVersion],'安装前必须发现未通知的新版本');
  const rapid=await desktop(true);await rapid.evaluate(version=>{holdDownload=true;pushVersion(version);},next);await rapid.waitForFunction(()=>typeof finishDownload==='function');assert.equal(await rapid.locator('#update-ready').isVisible(),false,'后台下载时不显示准备更新提示');await rapid.locator('nav [data-page=download]').click();await expectLatest(rapid,next);
  await rapid.evaluate(version=>pushVersion(version),later);await expectLatest(rapid,later);assert.equal(await rapid.evaluate(()=>releaseState.ready),false);assert.equal(await rapid.locator('.release-date').count(),0,'新版本不能展示旧版发布日期');await rapid.waitForTimeout(1100);await rapid.evaluate(version=>pushVersion(version),finalVersion);await expectLatest(rapid,finalVersion);await rapid.waitForTimeout(1100);await rapid.evaluate(()=>{holdDownload=false;finishDownload();});
  await rapid.waitForFunction(version=>releaseState.ready&&releaseState.latest.version===version,finalVersion);assert.deepEqual(await rapid.evaluate(()=>downloadedVersions),[next,finalVersion],'下载期间多个发布只接续最新版本');assert.equal(await rapid.evaluate(()=>counts.installs),0);
  await rapid.evaluate(()=>{checkFailure=true;});await rapid.locator('#update-ready').click();await rapid.waitForFunction(()=>!installUpdateRunning&&!!releaseState.error);assert.equal(await rapid.evaluate(()=>counts.installs),0,'安装前检查失败不能安装旧包');

  const disabled=await desktop(false);await disabled.evaluate(version=>pushVersion(version),next);await disabled.waitForFunction(version=>document.querySelector('#update-ready').textContent.includes(version),next);
  assert.deepEqual(await disabled.evaluate(()=>counts),{checks:0,downloads:0,installs:0});
  await disabled.locator('#update-ready').click();await disabled.locator('#download-update').waitFor();assert.equal(await disabled.evaluate(()=>counts.checks),1);assert.equal(await disabled.evaluate(()=>counts.downloads),0);
  await disabled.evaluate(version=>pushVersion(version),later);await expectLatest(disabled,later);assert.equal(await disabled.evaluate(()=>counts.checks),1,'关闭自动更新也应直接显示通知版本');assert.equal(await disabled.evaluate(()=>counts.downloads),0);
  await disabled.locator('nav [data-page=today]').click();await disabled.locator('nav [data-page=download]').click();await disabled.waitForFunction(()=>counts.checks===2&&!releaseState.busy);await expectLatest(disabled,later);assert.equal(await disabled.evaluate(()=>counts.downloads),0,'重新进入只刷新详情，不自动下载');
  await disabled.evaluate(()=>{holdDownload=true;});await disabled.locator('#download-update').click();await disabled.waitForFunction(()=>typeof finishDownload==='function');await disabled.evaluate(version=>pushVersion(version),finalVersion);await expectLatest(disabled,finalVersion);await disabled.evaluate(()=>{holdDownload=false;finishDownload();});await disabled.waitForFunction(()=>!releaseState.busy);assert.equal(await disabled.evaluate(()=>releaseState.readyVersion),later);assert.equal(await disabled.locator('#install-update').count(),0,'旧包下载完成也不能显示安装入口');assert.notEqual(await disabled.locator('#update-ready').textContent(),'重启并更新');await disabled.evaluate(()=>confirmUpdate());assert.equal(await disabled.evaluate(()=>counts.installs),0,'版本不匹配时不能安装');
  await disabled.evaluate(()=>{releaseState.ready=true;renderRelease();});assert.equal(await disabled.locator('#install-update').count(),0,'即使就绪标志滞后，也必须核对安装包版本');await disabled.evaluate(()=>confirmUpdate());assert.equal(await disabled.evaluate(()=>counts.installs),0);
  const unavailable=await desktop(true);await unavailable.evaluate(()=>{checkFailure=true;});await unavailable.locator('nav [data-page=download]').click();await unavailable.waitForFunction(()=>!releaseState.busy&&!!releaseState.error);await unavailable.evaluate(version=>pushVersion(version),next);await expectLatest(unavailable,next);await unavailable.waitForFunction(()=>!autoUpdateRunning);assert.equal(await unavailable.locator('.release-error').count(),0);assert.equal(await unavailable.evaluate(()=>counts.downloads),0,'最新版本显示不依赖下载成功');assert.equal(await unavailable.evaluate(()=>releaseState.currentVersion),installed,'当前已安装版本不能被通知修改');
  console.log('发布通知验证通过：真实网页长轮询、保留未提交内容、常驻提示、手机布局、手动刷新、断线重连、客户端立即下载与重复通知去重、关闭自动更新时仅提示、版本号先于下载刷新、后台失败时显示通知版本、重新进入更新页刷新详情。');
 }finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});

const {clientForRequest}=require('./client.cjs');
const {chromium}=require('playwright');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const downloadBase='https://github.com/kkkcreate/water-reminder/releases/download/';
 const windows={version:'3.9.10',publishedAt:'2026-12-11T00:00:00Z',url:downloadBase+'v3.9.10/qingyin-3.9.10-windows-x64.msi',size:5000000};
 const macos={version:'3.10.0',publishedAt:'2026-12-12T00:00:00Z',url:downloadBase+'macos-v3.10.0/qingyin-3.10.0-macos-arm64.dmg',size:10000000};
 let win=true,mac=true,invalid=false,fail=false;
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
  if(url.pathname==='/api/releases/desktop')return json(fail?503:200,fail?{error:'版本服务暂不可用'}:{
    ...(win?windows:{}),downloads:{...(win?{windows}:{}),...(mac?{macos:invalid?{...macos,url:'https://evil.test/app.dmg'}:macos}:{})}
  });
  if(url.pathname.startsWith('/api/'))return json(401,{});
  const root=clientForRequest(req),file=path.join(root,url.pathname==='/'?'index.html':url.pathname);
  if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.png')?'image/png':file.endsWith('.svg')?'image/svg+xml':'text/html');res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch({channel:require('./browser-channel.cjs'),headless:true});
 try{
  for(const [platform,ua,touch,expected,hint] of [['Win32','Windows NT 10.0',0,'windows'],['MacIntel','Macintosh',0,'macos'],['Win32','Macintosh',0,'macos','macOS'],['MacIntel','Windows NT 10.0',0,'windows','Windows'],['MacIntel','Macintosh',5,'other'],['Linux armv8l','Android',5,'other'],['Linux x86_64','Linux',0,'other']]){
   const page=await browser.newPage({viewport:{width:1240,height:860}});
   await page.addInitScript(({platform,ua,touch,hint})=>{Object.defineProperty(navigator,'platform',{get:()=>platform});Object.defineProperty(navigator,'userAgent',{get:()=>ua});Object.defineProperty(navigator,'maxTouchPoints',{get:()=>touch});Object.defineProperty(navigator,'userAgentData',{get:()=>hint?{platform:hint}:undefined});},{platform,ua,touch,hint});
   await page.goto(base+'/?page=download');await page.locator('[data-platform="macos"] .release-link').waitFor();
   await page.locator('.distribution-heading img').evaluate(img=>img.decode());
   assert.equal(await page.locator('.platform-download').count(),2);
   assert.ok(await page.locator('.release-link').evaluateAll(links=>links.every(link=>link.offsetHeight>=44)));
   assert.equal(await page.locator('.platform-download.recommended').count(),expected==='other'?0:1);
   if(expected!=='other')assert.equal(await page.locator('.recommended').getAttribute('data-platform'),expected);
   assert.equal(await page.locator('[data-platform="macos"] .release-link').getAttribute('href'),macos.url);
   assert.equal(await page.locator('[data-platform="windows"] a').getAttribute('href'),windows.url);
   const ordered=expected==='macos'?[macos,windows]:[windows,macos];
   assert.deepEqual(await page.locator('.platform-version strong').allTextContents(),ordered.map(asset=>'v'+asset.version));
   assert.deepEqual(await page.locator('.platform-download .release-link').evaluateAll(links=>links.map(link=>link.href)),ordered.map(asset=>asset.url));
   const guide=page.getByRole('region',{name:'Mac 版首次安装指南'});
   const shortcut=page.locator('[data-platform="macos"]').getByRole('link',{name:'首次安装指南'});
   assert.equal(await shortcut.getAttribute('href'),'#mac-install-guide');
   assert.equal(await page.locator('[data-platform="windows"] a').count(),1);
   assert.equal(await guide.locator('ol li').count(),3);
   assert.match(await guide.innerText(),/DMG.*应用程序[\s\S]*Apple 无法验证[\s\S]*系统设置.*隐私与安全性[\s\S]*安全性.*仍要打开.*验证身份.*打开/);
   assert.match(await guide.innerText(),/已损坏.*恶意软件.*请勿打开/);
   assert.equal(await guide.getByRole('link',{name:'Apple 官方说明'}).getAttribute('href'),'https://support.apple.com/zh-cn/102445');
   assert.equal(await page.locator('.release-versions').count(),0);
   assert.ok((await page.locator('[data-platform="macos"] .platform-requirements').textContent()).includes('仅支持 Apple 芯片'));
   const positions=()=>page.locator('.platform-download').evaluateAll(nodes=>nodes.map(n=>{const {left,top}=n.getBoundingClientRect();return {left,top};}));
   const cards=await positions();assert.equal(cards[0].top,cards[1].top);assert.ok(cards[0].left<cards[1].left);
   if(expected==='macos'){
    fs.mkdirSync(path.resolve(__dirname,'../../dist'),{recursive:true});
    await page.screenshot({path:path.resolve(__dirname,'../../dist/download-macos.png'),fullPage:true});
   }
   await page.setViewportSize({width:390,height:844});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   const stacked=await positions();assert.ok(stacked[0].top<stacked[1].top);
   assert.equal(await page.locator('.platform-download .release-link').first().getAttribute('href'),ordered[0].url);
   await shortcut.click();
   assert.ok(await guide.evaluate(el=>el.getBoundingClientRect().top>=0&&el.getBoundingClientRect().top<innerHeight));
   const help=guide.locator('summary');
   await help.focus();await page.keyboard.press('Enter');
   assert.match(await guide.innerText(),/1 小时内.*macOS 12.*系统偏好设置.*安全性与隐私.*通用/);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   if(ua==='Android'){
    await guide.screenshot({path:path.resolve(__dirname,'../../dist/mac-install-mobile.png')});
    await page.evaluate(()=>scrollTo(0,0));
    await page.screenshot({path:path.resolve(__dirname,'../../dist/download-mobile.png'),fullPage:true});
   }
   await page.close();
  }
  const page=await browser.newPage();mac=false;await page.goto(base+'/?page=download');await page.locator('[data-platform="windows"] a').waitFor();assert.ok(await page.locator('[data-platform="macos"] button').isDisabled());
  const guideElements=page.locator('#mac-install-guide,a[href="#mac-install-guide"]');
  assert.equal(await guideElements.count(),0,'Mac 暂未发布时不引导放行');
  mac=true;invalid=true;await page.locator('#check-update').click();await page.getByText('安装包来源无效',{exact:true}).waitFor();assert.equal(await page.locator('a[href*="evil.test"]').count(),0);
  assert.equal(await guideElements.count(),0,'来源无效时不引导放行');
  assert.equal(await page.locator('[data-platform="windows"] a').getAttribute('href'),windows.url);
  invalid=false;win=false;await page.locator('#check-update').click();
  await page.locator('[data-platform="windows"] button').waitFor();
  assert.equal(await page.locator('[data-platform="macos"] .release-link').getAttribute('href'),macos.url);
  assert.equal(await guideElements.count(),2,'恢复有效下载后应显示指南和入口');
  assert.deepEqual(await page.locator('.platform-version strong').allTextContents(),['v3.10.0']);
  win=true;fail=true;await page.locator('#check-update').click();await page.getByText('版本服务暂不可用',{exact:true}).waitFor();fail=false;await page.locator('#check-update').click();await page.locator('[data-platform="windows"] a').waitFor();
  for(const platform of ['windows','macos']){
   const desktop=await browser.newPage();
   await desktop.addInitScript(platform=>{
    // 让浏览器报告另一种系统，确认客户端始终以原生运行环境为准。
    Object.defineProperty(navigator,'platform',{get:()=>platform==='macos'?'Win32':'MacIntel'});
    Object.defineProperty(navigator,'userAgentData',{get:()=>undefined});
    const state={version:1,settings:{goal:2000,interval:60,quickAmounts:[450,500],start:'08:00',end:'22:00'},records:[],goals:{},runtime:{platform}};
    window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async cmd=>{
     if(cmd==='get_state')return state;
     if(cmd==='update_status')return {currentVersion:'3.10.0',automatic:false};
     if(cmd==='check_update')return {currentVersion:'3.10.0',latest:null,available:false,ready:false};
     if(cmd==='watch_release')return new Promise(()=>{});
     return false;
    }}};
   },platform);
   await desktop.setExtraHTTPHeaders({'x-qingyin-test-client':'desktop'});await desktop.goto(base+'/?page=download');
   await desktop.locator('nav [data-page="download"]').click();
   await desktop.getByText('暂未发布',{exact:true}).waitFor();
   await desktop.getByText(platform==='macos'?'macOS 客户端':'Windows 客户端',{exact:true}).waitFor();
   assert.equal(await desktop.locator('.platform-downloads,.release-link,#mac-install-guide,#download-update,#install-update').count(),0);
   await desktop.locator('nav [data-page="settings"]').click();
   assert.equal(await desktop.locator('[name="autoStart"]').getAttribute('aria-label'),platform==='macos'?'登录时启动':'开机启动');
   assert.equal(await desktop.locator('[name="closeAction"] option[value="tray"]').textContent(),platform==='macos'?'隐藏到菜单栏':'最小化到托盘');
   await desktop.close();
  }
  console.log('通过：桌面端原生平台识别与下载隔离，网页双入口、设备推荐、移动端布局、未发布状态、恶意链接拒绝与失败重试。');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});

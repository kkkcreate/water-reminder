const {clientForRequest}=require('./client.cjs');
const {chromium}=require('playwright');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
(async()=>{
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'qingyin-release-ui-'));
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
 const data={version:1,revision:0,settings:{goal:2000,interval:60,enabled:true,placement:'center',start:'08:00',end:'22:00',stopAtGoal:true,autoStart:false,closeAction:'tray',quickAmounts:[450,500]},goals:{[day]:2000},records:[],account:null,runtime:{}};
 const latest={version:'3.4.0',publishedAt:'2026-12-10T00:00:00Z',notes:'新增下载和更新\n<script>unsafe</script>',size:5000000,url:'https://github.com/kkkcreate/water-reminder/releases/download/v3.4.0/qingyin-3.4.0-windows-x64.msi'};
 let rankingCalls=[],failure=false,githubEnabled=false;
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost'),reply=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
  if(u.pathname==='/api/me')return reply(401,{error:'未登录'});
  if(u.pathname==='/api/auth/providers')return reply(200,{github:githubEnabled});
  if(u.pathname==='/api/releases/desktop')return reply(failure?503:200,failure?{error:'版本服务暂不可用'}:latest);
  if(u.pathname==='/api/leaderboard'){rankingCalls.push(u.searchParams.get('period'));return reply(200,{items:[{rank:1,userId:9,nickname:'小林',amount:1500,avatar:''},{rank:2,userId:10,nickname:'小周',amount:450,avatar:''}],total:60,page:Number(u.searchParams.get('page')),pageSize:50});}
  const root=clientForRequest(req),file=path.join(root,u.pathname==='/'?'index.html':u.pathname);if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.png')?'image/png':file.endsWith('.svg')?'image/svg+xml':file.endsWith('.ico')?'image/x-icon':'text/html');res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({channel:require('./browser-channel.cjs'),headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1240,height:860}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);await page.locator('.quick-buttons').waitFor();
  assert.equal(await page.locator('.brand-logo').evaluate(img=>img.complete&&img.naturalWidth>0),true);assert.equal((await page.request.get(base+'/favicon.ico')).status(),200);
  await page.locator('nav [data-page="leaderboard"]').click();await page.getByText('1.5 L',{exact:true}).waitFor();await page.getByText('450 ml',{exact:true}).waitFor();assert.equal(await page.locator('.is-me').count(),0);
  for(const period of ['week','month','year']){await page.locator(`[data-ranking="${period}"]`).click();await page.getByText('小林',{exact:true}).waitFor();}
  await page.locator('#ranking-next').click();await page.getByText('2 / 2',{exact:true}).waitFor();assert.deepEqual(rankingCalls.slice(0,4),['day','week','month','year']);
  for(const name of ['stats','calendar','settings','leaderboard','sync']){await page.locator('nav [data-page="'+name+'"]').click();assert.equal(new URL(page.url()).searchParams.get('page'),name);await page.reload();await page.locator('#content[data-page="'+name+'"]').waitFor();}
  await page.locator('nav [data-page="stats"]').click();await page.locator('nav [data-page="settings"]').click();await page.goBack();await page.locator('#content[data-page="stats"]').waitFor();await page.goForward();await page.locator('#content[data-page="settings"]').waitFor();
  await page.locator('nav [data-page="download"]').click();await page.locator('.release-link').waitFor();assert.equal(await page.locator('.release-link').getAttribute('href'),latest.url);assert.equal(await page.locator('.release-notes script').count(),0);
  await page.screenshot({path:path.join(out,'web-download.png'),fullPage:true});failure=true;await page.locator('#check-update').click();await page.getByText('版本服务暂不可用',{exact:true}).waitFor();failure=false;await page.locator('#check-update').click();await page.locator('.release-error').waitFor({state:'hidden'});
  await page.locator('nav [data-page="account"]').click();await page.waitForTimeout(150);assert.equal(await page.locator('#github-login').count(),0);githubEnabled=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByRole('button',{name:'使用 GitHub 登录',exact:true}).waitFor();
  const layout=await page.evaluate(()=>{const github=document.querySelector('#github-login').getBoundingClientRect(),email=document.querySelector('[name="email"]').getBoundingClientRect();return {width:Math.abs(github.width-email.width)<1,left:Math.abs(github.left-email.left)<1,above:github.bottom<email.top};});assert.deepEqual(layout,{width:true,left:true,above:true});await page.screenshot({path:path.join(out,'login.png'),fullPage:true});
  await page.locator('[data-auth-mode="register"]').click();await page.locator('[name="username"]').waitFor();assert.equal(await page.locator('#github-auth,#github-login,.auth-divider').count(),0,'注册页不显示 GitHub 登录或分隔线');
  const password=page.locator('#auth-form [name=password]'),confirmation=page.locator('#auth-form [name=confirmPassword]');
  await password.fill('test-password-123');await confirmation.fill('test-password-123');
  assert.equal(await password.getAttribute('type'),'password');assert.equal(await confirmation.getAttribute('type'),'password');
  await page.evaluate(()=>{window.visibilitySubmits=0;document.querySelector('#auth-form').noValidate=true;document.querySelector('#auth-form').addEventListener('submit',()=>visibilitySubmits++);});
  await page.getByRole('button',{name:'显示密码',exact:true}).click();assert.equal(await password.getAttribute('type'),'text');assert.equal(await confirmation.getAttribute('type'),'password');
  assert.equal(await page.getByRole('button',{name:'隐藏密码',exact:true}).getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'显示确认密码',exact:true}).click();assert.equal(await confirmation.getAttribute('type'),'text');
  await page.getByRole('button',{name:'隐藏密码',exact:true}).click();await page.getByRole('button',{name:'隐藏确认密码',exact:true}).click();
  assert.equal(await password.inputValue(),'test-password-123');assert.equal(await confirmation.inputValue(),'test-password-123');assert.equal(await page.evaluate(()=>visibilitySubmits),0,'切换可见性不能提交注册');
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(out,'register-password-visibility.png'),fullPage:true});await page.setViewportSize({width:1240,height:860});
  await page.reload();await page.locator('[name="username"]').waitFor();assert.equal(await page.locator('#github-auth,#github-login,.auth-divider').count(),0,'刷新注册页后仍不显示 GitHub');assert.equal(await page.locator('#auth-form [name=password]').getAttribute('type'),'password');assert.equal(await page.locator('#auth-form [name=confirmPassword]').getAttribute('type'),'password');await page.locator('[data-auth-mode="login"]').click();await page.locator('#github-login').waitFor();await page.locator('[data-auth-mode="reset_password"]').click();assert.equal(await page.locator('#github-auth').count(),0);await page.locator('[data-auth-mode="login"]').click();assert.equal(await page.locator('input[name="rememberMe"]').isChecked(),true);
  const native=await browser.newPage({viewport:{width:1240,height:860}});native.on('pageerror',e=>errors.push(e.message));
  await native.addInitScript(({data,latest})=>{
   let installed=0,failed=false,polls=0,ready=false;window.testInstalled=()=>installed;window.testFail=value=>failed=value;
   window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(command,args)=>{
    if(command==='get_state')return structuredClone(data);
    if(command==='cloud_action'){if(args.action==='providers')return {github:true};if(args.action==='github_start')return {pending:true};if(args.action==='github_finish'){polls++;if(polls<2)return {pending:true};return {...data,account:{user:{id:3,nickname:'GitHub用户',email:'',githubLogin:'octocat'}},localRecords:0};}if(args.action==='migration_preview')return {...data,account:{user:{id:3,nickname:'GitHub用户',email:'',githubLogin:'octocat'}},localRecords:0};return data;}
    if(command==='update_status')return {currentVersion:'3.3.0'};
    if(command==='check_update')return {currentVersion:'3.3.0',latest,available:true,ready};
    if(command==='download_update'){if(failed)throw '签名校验失败';ready=true;return;}
    if(command==='install_update'){installed++;return;}
    throw Error(command);
   }}};
  },{data,latest});
  await native.setExtraHTTPHeaders({'x-qingyin-test-client':'desktop'});await native.goto(base);await native.locator('nav [data-page="download"]').click();await native.getByText('v3.3.0',{exact:true}).waitFor();await native.locator('#check-update').click();await native.locator('#download-update').waitFor();
  assert.equal(await native.locator('.platform-downloads,.release-link').count(),0);
  assert.equal(await native.locator('#update-dialog,.update-changes').count(),0);
  await native.evaluate(()=>testFail(true));await native.locator('#download-update').click();await native.getByText('签名校验失败',{exact:true}).waitFor();assert.equal(await native.locator('#install-update').count(),0);
  await native.evaluate(()=>testFail(false));await native.locator('#check-update').click();await native.locator('#download-update').click();await native.locator('#install-update').click();assert.equal(await native.evaluate(()=>testInstalled()),1);assert.equal(await native.locator('.platform-downloads,.release-link').count(),0);
  assert.equal(await native.locator('#update-dialog,.update-changes').count(),0);
  await native.locator('nav [data-page="account"]').click();await native.locator('#github-login').click();await native.locator('#github-unlink').waitFor();assert.equal(await native.locator('#auth-form').count(),0);
  const profile=await browser.newPage({viewport:{width:1440,height:900}});profile.on('pageerror',e=>errors.push(e.message));
  await profile.addInitScript(data=>{let snapshot={...data,account:{user:{id:4,nickname:'小林',email:'lin@example.test',githubLogin:''}},localRecords:0};window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(command,args)=>{if(command==='get_state')return snapshot;if(command==='cloud_action'){if(args.action==='providers')return {github:true};if(args.action==='github_start'){if(!args.value.bind)throw Error('应发起绑定');return {pending:true};}if(args.action==='github_finish'){snapshot.account.user.githubLogin='xiaolin';return snapshot;}return snapshot;}return snapshot;}}};},data);
  await profile.setExtraHTTPHeaders({'x-qingyin-test-client':'desktop'});await profile.goto(base);await profile.locator('nav [data-page="account"]').click();await profile.locator('.account-profile #github-login').waitFor();assert.ok((await profile.locator('#github-login').boundingBox()).width<120);await profile.locator('#github-auth').getByText('未绑定',{exact:true}).waitFor();await profile.screenshot({path:path.join(out,'account-unbound.png'),fullPage:true});
  await profile.locator('#github-login').click();await profile.locator('#account-dialog').getByText('验证身份',{exact:true}).waitFor();await profile.locator('#account-cancel').click();

  await page.setViewportSize({width:390,height:844});await page.locator('nav [data-page="download"]').click();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(out,'mobile-download.png'),fullPage:true});assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,checks:['游客排行榜四周期和分页','毫升与升','Logo和favicon','网页下载链接与失败重试','更新签名失败阻止安装','确认后才安装','桌面GitHub授权轮询','移动端布局','配置启用后自动刷新入口','第三方登录与邮箱同宽且置顶','注册和找回密码切换','刷新保留页签','浏览器前进后退还原页签','资料卡内紧凑绑定按钮','绑定前验证身份'],screenshots:out}));
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});

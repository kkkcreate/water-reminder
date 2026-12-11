const {chromium}=require('playwright');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
(async()=>{
 const root=path.resolve(__dirname,'../src'),out=fs.mkdtempSync(path.join(os.tmpdir(),'qingyin-account-settings-'));
 const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://localhost').pathname,file=path.join(root,name==='/'?'index.html':name);if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.png')?'image/png':'text/html');res.end(fs.readFileSync(file));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
   const data={version:1,revision:0,settings:{goal:2000,interval:60,enabled:true,placement:'center',start:'08:00',end:'22:00',stopAtGoal:true,autoStart:false,closeAction:'tray',quickAmounts:[450,500]},goals:{[day]:2000},records:[],account:{user:{id:7,username:'tester',nickname:'小林',email:'test@example.test',githubLogin:'octocat',hasPassword:true}},runtime:{}};
   let verified=false,verifyGithub=false;window.actions=[];window.setTestRole=role=>data.account.user.role=role;
   window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(command,args)=>{
    if(command==='get_state')return structuredClone(data);
    if(command==='update_status')return {automatic:false,currentVersion:'3.5.2',updatedFrom:sessionStorage.getItem('updated')?null:'3.5.1',releaseNotes:['更新内容仅在安装完成后展示','<script>unsafe</script>']};
    if(command==='acknowledge_update'){sessionStorage.setItem('updated','1');return;}
    if(command==='cloud_action'){
     const a=args.action,v=args.value||{};window.actions.push({a,v});
     if(a==='providers')return {github:true};
     if(a==='account_code')return {};
     if(a==='account_verify'){if(v.password!=='correct-password')throw '当前密码不正确';verified=true;return {verified:true};}
     if(a==='github_start'){verifyGithub=v.verify;if(!verifyGithub&&!verified)throw '请先验证身份';return {pending:true};}
     if(a==='github_finish'){if(verifyGithub){verified=true;return {verified:true};}data.account.user.githubLogin='new-github';return structuredClone(data);}
     if(a==='account_action'){
      if(!['username','nickname'].includes(v.action)&&!verified)throw '请先验证身份';
      if(v.action==='username'){if(v.username==='taken')throw '用户名已被使用';data.account.user.username=v.username;}
      if(v.action==='nickname')data.account.user.nickname=v.nickname;
      if(v.action==='email'){if(v.code!=='123456')throw '验证码无效';data.account.user.email=v.email;}
      if(v.action==='unlink_email')data.account.user.email='';
      if(v.action==='unlink_github')data.account.user.githubLogin='';
      if(v.action==='password')data.account.user.hasPassword=true;
      if(v.action==='delete'){if(v.confirmation!=='注销')throw '请输入“注销”';data.account=null;data.records=[];}
      verified=false;
     }
     return structuredClone(data);
    }
    throw Error(command);
   }}};
  });
  await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('#updated-dialog').waitFor();assert.match(await page.locator('#updated-dialog').textContent(),/更新内容仅在安装完成后展示/);assert.equal(await page.locator('#updated-dialog script').count(),0);assert.equal(await page.locator('#update-dialog').count(),0);await page.screenshot({path:path.join(out,'update-complete.png'),fullPage:true});await page.locator('#updated-dismiss').click();await page.reload();await page.locator('.quick-buttons').waitFor();assert.equal(await page.locator('#updated-dialog').count(),0);
  await page.locator('nav [data-page="account"]').click();await page.locator('#edit-username').waitFor();await page.getByText('test@example.test',{exact:true}).waitFor();await page.getByText('octocat',{exact:true}).waitFor();await page.screenshot({path:path.join(out,'account.png'),fullPage:true});
  await page.evaluate(async()=>{setTestRole('admin');state=await water.getState();render();});assert.equal(await page.locator('#edit-email,#unlink-email,#edit-password,#delete-account').count(),0);await page.evaluate(async()=>{setTestRole('user');state=await water.getState();render();});
  await page.locator('#edit-username').click();await page.locator('#account-dialog input[name=username]').fill('taken');await page.locator('#account-dialog [type=submit]').click();await page.getByText('用户名已被使用',{exact:true}).waitFor();await page.locator('#account-dialog input[name=username]').fill('renamed');await page.locator('#account-dialog [type=submit]').click();await page.locator('.profile-heading p').filter({hasText:'@renamed'}).waitFor();assert.equal(await page.locator('.profile-heading h2').textContent(),'小林');await page.locator('#edit-nickname').click();await page.locator('#account-dialog input[name=nickname]').fill('新的昵称');await page.locator('#account-dialog [type=submit]').click();await page.locator('.profile-heading h2').filter({hasText:'新的昵称'}).waitFor();assert.equal(await page.locator('.profile-heading p').textContent(),'@renamed');
  async function verify(){await page.locator('#account-dialog input[name=password]').fill('correct-password');await page.locator('#account-dialog [type=submit]').click();}
  await page.locator('#edit-email').click();await page.locator('#account-dialog input[name=password]').fill('wrong');await page.locator('#account-dialog [type=submit]').click();await page.getByText('当前密码不正确',{exact:true}).waitFor();await verify();await page.locator('#account-dialog input[name=email]').fill('new@example.test');await page.locator('#account-send-code').click();await page.locator('#account-dialog input[name=code]').fill('123456');await page.locator('#account-dialog [type=submit]').click();await page.getByText('new@example.test',{exact:true}).waitFor();
  await page.locator('#github-login').click();await page.locator('#account-github-verify').click();await page.locator('#account-dialog h2').filter({hasText:'更换 GitHub'}).waitFor();await page.locator('#account-dialog [type=submit]').click();await page.getByText('new-github',{exact:true}).waitFor();
  await page.locator('#unlink-email').click();await verify();await page.locator('#account-dialog [type=submit]').click();await page.locator('#edit-email').filter({hasText:'绑定'}).waitFor();await page.locator('#github-unlink').click();await page.getByText('邮箱和 GitHub 至少需要保留一个',{exact:true}).waitFor();assert.equal(await page.locator('#account-dialog[open]').count(),0);
  await page.locator('#delete-account').click();await verify();await page.locator('#account-dialog input[name=confirmation]').fill('错误');await page.locator('#account-dialog [type=submit]').click();await page.getByText('请输入“注销”',{exact:true}).waitFor();await page.locator('#account-dialog input[name=confirmation]').fill('注销');await page.locator('#account-dialog [type=submit]').click();await page.locator('#auth-form').waitFor();assert.equal(await page.locator('#auth-form input[name=email]').getAttribute('type'),'text');assert.deepEqual(errors,[]);
  console.log('账户设置检查通过：修改用户名、冲突反馈、身份验证、换绑邮箱和 GitHub、最后登录方式保护、注销确认、更新完成仅提示一次。截图：'+out);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});

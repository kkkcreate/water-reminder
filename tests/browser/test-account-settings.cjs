const {chromium}=require('playwright');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
(async()=>{
 const root=require('./client.cjs').client('desktop'),out=fs.mkdtempSync(path.join(os.tmpdir(),'qingyin-account-settings-'));
 const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://localhost').pathname,file=path.join(root,name==='/'?'index.html':name);if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.png')?'image/png':'text/html');res.end(fs.readFileSync(file));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const browser=await chromium.launch({channel:require('./browser-channel.cjs'),headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
   const data={version:1,revision:0,settings:{goal:2000,interval:60,enabled:true,placement:'center',start:'08:00',end:'22:00',stopAtGoal:true,autoStart:false,closeAction:'tray',quickAmounts:[450,500]},goals:{[day]:2000},records:[],account:{user:{id:7,username:'tester',nickname:'小林',email:'test@example.test',githubLogin:'octocat',hasPassword:true}},runtime:{}};
   let verified=false,verifyGithub=false;window.actions=[];window.verifyWait=0;window.setTestRole=role=>data.account.user.role=role;
   window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(command,args)=>{
    if(command==='get_state')return structuredClone(data);
    if(command==='update_status')return {automatic:false,currentVersion:'3.5.2',updatedFrom:sessionStorage.getItem('updated')?null:'3.5.1',releaseNotes:['更新内容仅在安装完成后展示','<script>unsafe</script>']};
    if(command==='acknowledge_update'){sessionStorage.setItem('updated','1');return;}
    if(command==='cloud_action'){
     const a=args.action,v=args.value||{};window.actions.push({a,v});
     if(a==='providers')return {github:true};
     if(a==='account_code')return {};
     if(a==='account_verify'){if(window.verifyWait)await new Promise(resolve=>setTimeout(resolve,window.verifyWait));if(v.password!=='correct-password')throw '当前密码不正确';verified=true;return {verified:true};}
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
  for(const [edit,unlink] of [['edit-email','unlink-email'],['github-login','github-unlink']]){const dimensions=async id=>page.locator('#'+id).evaluate(el=>{const s=getComputedStyle(el);return [s.height,s.minWidth,s.padding,s.borderWidth,s.borderRadius];});assert.deepEqual(await dimensions(edit),await dimensions(unlink));assert.equal(await page.locator('#'+unlink).evaluate(el=>getComputedStyle(el).color),'rgb(180, 35, 24)');}
  await page.evaluate(async()=>{setTestRole('admin');state=await water.getState();render();});assert.equal(await page.locator('#edit-email,#unlink-email,#edit-password,#delete-account').count(),0);await page.evaluate(async()=>{setTestRole('user');state=await water.getState();render();});
  await page.locator('#profile-username').fill('taken');await page.locator('#edit-username').click();await page.getByText('用户名已被使用',{exact:true}).waitFor();await page.locator('#profile-username').fill('renamed');await page.locator('#edit-username').click();await page.waitForFunction(()=>state.account.user.username==='renamed');assert.equal(await page.locator('#profile-nickname').inputValue(),'小林');await page.locator('#profile-nickname').fill('新的昵称');await page.locator('#edit-nickname').click();await page.waitForFunction(()=>state.account.user.nickname==='新的昵称');assert.equal(await page.locator('#profile-username').inputValue(),'renamed');
  const settingsBox=await page.locator('.user-settings').boundingBox();assert.ok(settingsBox.y+settingsBox.height>=860,'设置面板应填满剩余高度');
  assert.equal(await page.locator('#content [data-user-section],#content .profile-heading').count(),0);assert.equal(await page.locator('.account-delete-title').evaluate(el=>getComputedStyle(el).color),'rgb(180, 35, 24)');assert.equal(await page.locator('#delete-account').evaluate(el=>getComputedStyle(el).color),'rgb(180, 35, 24)');await page.screenshot({path:path.join(out,'user-settings-profile.png'),fullPage:true});
  await page.locator('#profile-nickname').fill('尚未保存的昵称');await page.evaluate(()=>render());assert.equal(await page.locator('#profile-nickname').inputValue(),'尚未保存的昵称');await page.locator('#profile-nickname').fill('新的昵称');
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,'user-settings-profile-mobile.png'),fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.setViewportSize({width:1280,height:900});
  await page.locator('#web-account').click();await page.screenshot({path:path.join(out,'account-menu.png'),fullPage:true});await page.locator('#page-title').click();assert.equal(await page.locator('#account-menu').isVisible(),false);
  assert.equal(await page.locator('#content button').filter({hasText:'退出登录'}).count(),0);

  async function openSetting(id){await page.locator('#'+id).click();}

  async function verify(){await page.locator('#account-dialog input[name=password]').fill('correct-password');await page.locator('#account-dialog [type=submit]').click();}
  await page.locator('#edit-email').click();await page.locator('#account-dialog input[name=password]').fill('wrong');await page.locator('#account-dialog [type=submit]').click();await page.getByText('当前密码不正确',{exact:true}).waitFor();await verify();await page.locator('#account-dialog input[name=email]').fill('new@example.test');await page.locator('#account-send-code').click();await page.locator('#account-dialog input[name=code]').fill('123456');await page.locator('#account-dialog [type=submit]').click();await page.getByText('new@example.test',{exact:true}).waitFor();
  await page.locator('#github-login').click();await page.locator('#account-github-verify').click();await page.locator('#account-dialog h2').filter({hasText:'更换 GitHub'}).waitFor();await page.locator('#account-dialog [type=submit]').click();await page.getByText('new-github',{exact:true}).waitFor();
  const destructiveCount=()=>page.evaluate(()=>actions.filter(item=>item.a==='account_action'&&['delete','unlink_email','unlink_github'].includes(item.v.action)).length);
  for(const id of ['delete-account','unlink-email','github-unlink']){
   const before=await destructiveCount();await openSetting(id);
   await page.locator('#account-action-warning').waitFor();assert.equal(await page.evaluate(()=>document.activeElement.id),'account-cancel');
   await verify();assert.equal(await page.locator('#account-dialog [type=submit]').isDisabled(),true);
   await page.locator('#account-action-form').evaluate(form=>form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
   assert.equal(await destructiveCount(),before,'未确认时不能发送注销或解绑请求');
   await page.keyboard.press('Enter');assert.equal(await page.locator('#account-dialog[open]').count(),0,'默认回车应取消操作');
   assert.equal(await destructiveCount(),before);
  }
  await openSetting('delete-account');await page.evaluate(()=>verifyWait=300);await verify();await page.locator('#account-cancel').click();await page.waitForTimeout(450);
  assert.equal(await page.locator('#account-dialog[open]').count(),0,'取消后迟到的验证响应不能重新打开确认框');await page.evaluate(()=>verifyWait=0);
  // 模拟网页从 GitHub 验证返回：只能打开最终确认页，不得自动执行破坏性操作。
  await page.evaluate(()=>{water.desktop=false;sessionStorage.setItem('qingyin-account-action',JSON.stringify({action:'unlink_github',userId:7}));bindAccountManagement();});
  await page.locator('#account-dialog input[name=confirmUnlink]').waitFor();assert.equal(await page.locator('#account-dialog [type=submit]').isDisabled(),true);assert.equal(await destructiveCount(),0);
  await page.locator('#account-dialog input[name=confirmUnlink]').check();await page.locator('#account-cancel').click();await page.evaluate(()=>water.desktop=true);
  await openSetting('github-unlink');await verify();assert.equal(await page.locator('#account-dialog input[name=confirmUnlink]').isChecked(),false,'重新打开必须重新确认');
  await page.locator('#account-dialog input[name=confirmUnlink]').check();await page.locator('#account-dialog [type=submit]').click();await page.locator('#github-login').filter({hasText:'绑定'}).waitFor();assert.equal(await destructiveCount(),1);
  await page.locator('#github-login').click();await verify();await page.locator('#account-dialog [type=submit]').click();await page.getByText('new-github',{exact:true}).waitFor();
  await openSetting('unlink-email');await verify();await page.locator('#account-dialog input[name=confirmUnlink]').check();assert.ok((await page.locator('#account-dialog input[name=confirmUnlink]').boundingBox()).width<=20);assert.equal(await page.locator('#account-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth),true);await page.screenshot({path:path.join(out,'unlink-confirmation.png'),fullPage:true});await page.locator('#account-dialog [type=submit]').click();await page.locator('#edit-email').filter({hasText:'绑定'}).waitFor();
  await openSetting('github-unlink');await page.getByText('邮箱和 GitHub 至少需要保留一个',{exact:true}).waitFor();assert.equal(await page.locator('#account-dialog[open]').count(),0);
  await openSetting('delete-account');await verify();await page.locator('#account-dialog input[name=confirmation]').fill('注销');assert.equal(await page.locator('#account-dialog [type=submit]').isDisabled(),true);
  await page.locator('#account-dialog input[name=confirmation]').fill('renamed ');assert.equal(await page.locator('#account-dialog [type=submit]').isDisabled(),true);
  assert.equal(await destructiveCount(),2);
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,'delete-confirmation-mobile.png'),fullPage:true});
  assert.equal(await page.locator('#account-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth),true,'确认对话框不能横向溢出');
  await page.locator('#account-dialog input[name=confirmation]').fill('renamed');assert.equal(await page.locator('#account-dialog [type=submit]').isEnabled(),true);
  await page.evaluate(()=>{state.account.user.id=8;});await page.locator('#account-dialog [type=submit]').click();await page.getByText('账户已变更，请关闭后重试',{exact:true}).waitFor();assert.equal(await destructiveCount(),2);await page.evaluate(()=>{state.account.user.id=7;});
  await page.locator('#account-dialog [type=submit]').click();await page.locator('#auth-form').waitFor();assert.equal(await destructiveCount(),3);
  assert.equal(await page.locator('#auth-form input[name=email]').getAttribute('type'),'text');assert.deepEqual(errors,[]);
  console.log('账户设置检查通过：修改用户名、冲突反馈、身份验证、换绑邮箱和 GitHub、最后登录方式保护、注销账户名确认、双解绑勾选确认、默认取消、重复打开重新确认、GitHub 返回不自动执行、迟到验证响应和账户切换保护、更新完成仅提示一次。截图：'+out);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});

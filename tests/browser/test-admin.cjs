const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');

(async()=>{
 const root=path.resolve(__dirname,'../../../water-reminder-server/web');
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'qingyin-admin-ui-'));
 const server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://localhost').pathname,file=path.join(root,name==='/'?'index.html':name);
  if(!file.startsWith(root)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:require('./browser-channel.cjs'),headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:920}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const admin={id:1,email:'owner@example.test',nickname:'管理员',role:'admin',createdAt:'2026-12-10T00:00:00Z',disabled:false,records:27,amount:13500};
  let current=null,users=[admin,{id:2,email:'member@example.test',nickname:'<img src=x onerror=alert(1)>',role:'user',createdAt:admin.createdAt,disabled:false,records:9,amount:4500},{id:3,email:'other@example.test',nickname:'小林',role:'user',createdAt:admin.createdAt,disabled:true,records:1,amount:450}],calls=[],audit=[],config={clientId:"",hasSecret:false,enabled:false,callbackUrl:"https://water.test/api/auth/github/callback"};
  users[2].avatar=await page.evaluate(()=>{const c=document.createElement("canvas");c.width=1600;c.height=1200;const ctx=c.getContext("2d");ctx.fillStyle="#237b63";ctx.fillRect(0,0,1600,1200);return c.toDataURL("image/png");});
  await page.route('**/api/**',async route=>{
   const req=route.request(),url=new URL(req.url()),body=req.postDataJSON(),headers=req.headers();let data={},status=200;
   if(url.pathname==='/api/releases/watch')return route.fulfill({status:204,body:''});
   if(url.pathname==='/api/auth/providers'){data={github:config.enabled};}
   else if(url.pathname==='/api/me'){if(current)data=current;else{status=401;data={error:'请登录'};}}
   else if(url.pathname==='/api/state'){const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());data={version:1,revision:0,records:[],goals:{[day]:2000},settings:{goal:2000,interval:60,enabled:true,placement:'center',start:'08:00',end:'22:00',stopAtGoal:true,autoStart:false,closeAction:'tray',quickAmounts:[450,500]}};}
   else if(url.pathname==='/api/auth/login'){current=body.email===admin.email?admin:users[1];data={user:current};}
   else if(url.pathname==='/api/auth/github/start'){assert.equal(body.rememberMe,true);data={flow:'a'.repeat(64),url:'https://github.com/login/oauth/authorize?client_id=test'};}
   else if(url.pathname==='/api/auth/github/finish'){assert.equal(body.flow,'a'.repeat(64));current=admin;data={user:admin,remembered:true};}
   else if(url.pathname==='/api/leaderboard'){data={items:[{rank:1,userId:1,nickname:admin.nickname,amount:13500,avatar:''}],total:1,page:1,pageSize:50};}
   else if(url.pathname==='/api/auth/logout'){current=null;}
   else if(url.pathname.startsWith('/api/admin/')&&!current){status=401;data={error:'登录已失效'};}
   else if(url.pathname==='/api/admin/github'){if(req.method()==='PUT'){config={...config,clientId:body.clientId,hasSecret:!!body.clientSecret||config.hasSecret,enabled:body.enabled};}data=config;}
   else if(url.pathname==='/api/admin/users'){
    const filtered=users.filter(x=>(x.email.includes(url.searchParams.get('q')||'')||x.nickname.includes(url.searchParams.get('q')||''))&&(!url.searchParams.get('status')||(url.searchParams.get('status')==='disabled')===x.disabled));
    data={items:filtered,total:filtered.length,page:1,pageSize:25,summary:{total:users.length,active:users.filter(x=>!x.disabled).length,disabled:users.filter(x=>x.disabled).length}};
   }else if(url.pathname==='/api/admin/audit'){data={items:audit,page:1,hasMore:false};}
   else{
    const match=url.pathname.match(/^\/api\/admin\/users\/(\d+)\/(disable|enable|logout|delete)$/);assert.ok(match);
    assert.equal(headers['x-qingyin-request'],'1');assert.equal(headers['x-qingyin-account'],'1');
    const id=Number(match[1]),action=match[2],target=users.find(x=>x.id===id);calls.push({id,action,body});
    assert.notEqual(id,1);
    if(action==='delete'){assert.equal(body.confirmation,target.email);users=users.filter(x=>x.id!==id);}
    if(action==='disable'||action==='enable')target.disabled=action==='disable';
    audit.unshift({id:audit.length+1,actorId:1,targetId:id,action,createdAt:admin.createdAt,email:action==='delete'?'':target.email});data={ok:true};
   }
   await route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/admin.html`);
  await page.locator('#login-form').waitFor({state:'visible'});
  assert.equal(await page.locator('#workspace').isVisible(),false);assert.equal(await page.locator('#admin-nav').isVisible(),false);assert.equal(await page.locator('#error').isVisible(),false);
  await page.screenshot({path:path.join(out,'login.png'),fullPage:true});
  await page.getByLabel('用户名或邮箱',{exact:true}).fill('member@example.test');await page.getByLabel('密码',{exact:true}).fill('not-a-real-password');await page.getByRole('button',{name:'登录',exact:true}).click();
  await page.getByText('该账户没有管理员权限').waitFor();assert.equal(await page.locator('#workspace').isVisible(),false);
  await page.getByLabel('用户名或邮箱',{exact:true}).fill(admin.email);await page.getByLabel('密码',{exact:true}).fill('not-a-real-password');await page.getByRole('button',{name:'登录',exact:true}).click();
  await page.locator('[data-id="2"][data-action="disable"]').waitFor();
  assert.equal(await page.locator('[data-id="1"]').count(),0);assert.equal(await page.locator('#results img').count(),1);
  assert.deepEqual(await page.locator('#results img.avatar').evaluate(img=>({width:img.getBoundingClientRect().width,height:img.getBoundingClientRect().height,fit:getComputedStyle(img).objectFit})),{width:36,height:36,fit:'cover'});
  assert.equal(await page.locator('#results span.avatar').first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(229, 241, 233)');
  await page.screenshot({path:path.join(out,'users.png'),fullPage:true});
  for(const action of ['disable','enable','logout']){
   await page.locator(`[data-id="2"][data-action="${action}"]`).click();await page.locator('#confirm-action').click();await page.locator('#confirm').waitFor({state:'hidden'});
   await page.waitForFunction(()=>document.querySelector('#results').getAttribute('aria-busy')!=='true');
  }
  assert.equal(calls.length,3);
  await page.locator('[data-id="2"][data-action="delete"]').click();await page.locator('#confirm-email').fill('wrong@example.test');await page.locator('#confirm-action').click();await page.getByText('输入的账户信息不匹配').waitFor();assert.equal(calls.length,3);
  await page.screenshot({path:path.join(out,'delete-confirmation.png'),fullPage:true});
  await page.locator('#confirm-email').fill('member@example.test');await page.locator('#confirm-action').click();await page.locator('#confirm').waitFor({state:'hidden'});await page.locator('[data-id="2"]').first().waitFor({state:'hidden'});assert.equal(calls.at(-1).action,'delete');
  await page.getByRole('button',{name:'操作记录',exact:true}).click();await page.getByText('账户 #2').waitFor();
  await page.getByRole('button',{name:'用户管理',exact:true}).click();await page.getByText('小林',{exact:true}).waitFor();
  await page.locator('[data-view="github"]').click();await page.locator('#github-form').waitFor();
  await page.reload();await page.locator('#github-form').waitFor();assert.equal(new URL(page.url()).searchParams.get('view'),'github');assert.equal(await page.locator('[data-view="github"]').getAttribute('class'),'active');
  assert.equal(await page.locator('#admin-list').isVisible(),false);
  await page.locator('#github-form [name="clientId"]').fill('test-id');await page.locator('#github-form [name="clientSecret"]').fill('test-only-secret-not-real');await page.locator('#github-form [name="enabled"]').check();await page.locator('#github-form button').click();await page.getByText('GitHub 登录已启用',{exact:true}).waitFor();assert.equal(await page.locator('#github-form [name="clientSecret"]').inputValue(),'');
  await page.locator('#logout').click();await page.locator('#login-form').waitFor();assert.equal(await page.locator('#workspace').isVisible(),false);assert.equal(await page.locator('#admin-nav').isVisible(),false);assert.equal(await page.locator('#results').textContent(),'');assert.equal(await page.locator('#error').isVisible(),false);await page.locator('#admin-github-start').waitFor();
  await page.screenshot({path:path.join(out,'logged-out.png'),fullPage:true});
  await page.route('https://github.com/login/oauth/authorize?**',route=>route.fulfill({contentType:'text/html',body:'<p>测试授权页面</p>'}));
  await page.locator('#admin-github-start').click();await page.waitForURL('https://github.com/login/oauth/authorize?**');
  await page.goto('http://127.0.0.1:'+server.address().port+'/?account=1&githubFlow='+('a'.repeat(64)));await page.waitForURL('**/admin.html');await page.locator('#workspace').waitFor();
  await page.locator('#logout').click();await page.locator('#login-form').waitFor();
  await page.getByLabel('用户名或邮箱',{exact:true}).fill(admin.email);await page.getByLabel('密码',{exact:true}).fill('not-a-real-password');await page.getByRole('button',{name:'登录',exact:true}).click();await page.getByText('小林',{exact:true}).waitFor();
  current=null;await page.locator('#refresh').click();await page.locator('#login-form').waitFor();assert.equal(await page.locator('#workspace').isVisible(),false);assert.equal(await page.locator('#admin-nav').isVisible(),false);
  await page.getByLabel('用户名或邮箱',{exact:true}).fill(admin.email);await page.getByLabel('密码',{exact:true}).fill('not-a-real-password');await page.getByRole('button',{name:'登录',exact:true}).click();await page.getByText('小林',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,'mobile.png'),fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const avatarStyle=await page.locator('#results span.avatar').first().evaluate(el=>{const s=getComputedStyle(el);return [s.width,s.height,s.backgroundColor,s.color,s.borderRadius,s.fontSize,s.fontWeight];});
  await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.locator('nav [data-page="leaderboard"]').click();await page.locator('.ranking-user .avatar').waitFor();
  assert.deepEqual(await page.locator('.ranking-user .avatar').evaluate(el=>{const s=getComputedStyle(el);return [s.width,s.height,s.backgroundColor,s.color,s.borderRadius,s.fontSize,s.fontWeight];}),avatarStyle);
  await page.locator('nav [data-page="account"]').click();
  await page.getByRole('link',{name:'用户管理',exact:true}).waitFor();
  current={...admin,id:8,email:'ordinary@example.test',role:'user'};
  await page.goto('http://127.0.0.1:'+server.address().port+'/?account=1');await page.locator('.connection-identity').getByText(current.email,{exact:true}).waitFor();
  assert.equal(await page.getByRole('link',{name:'用户管理',exact:true}).count(),0);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,checked:['管理员登录','普通用户拒绝','安全渲染昵称','保护自身账户','禁用与恢复','强制退出','删除确认','操作记录','移动布局','退出后独立登录界面','会话过期隐藏管理区域','GitHub配置保存回读','大图固定尺寸','默认头像样式与排行榜一致','管理员GitHub登录后返回后台','刷新保留管理页签'],screenshots:out}));
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});

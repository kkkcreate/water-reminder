const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
async function check({mainWindow, getReminder, getDisplay, trigger, block, getClock}) {
  const wait = ms => new Promise(r => setTimeout(r,ms));
  const js = source => mainWindow.webContents.executeJavaScript(source);
  const dir=path.join(__dirname,'../artifacts'); fs.mkdirSync(dir,{recursive:true});
  const shot=async(name,win=mainWindow)=>{await wait(300);fs.writeFileSync(path.join(dir,`${name}.png`),(await win.webContents.capturePage()).toPNG());};
  await wait(1200);
  assert.ok((await js('document.body.innerText')).includes('今日饮水'));
  for(let i=0;i<40 && getDisplay()==='starting';i++)await wait(250);
  assert.equal(getDisplay(),'ready','Windows 显示状态监听必须启动成功');
  await shot('overview');
  const initial=await js('window.water.getState()');
  await js(`document.querySelector('[data-add="250"]').click()`); await wait(200);
  let current=await js('window.water.getState()');assert.equal(current.records.length,initial.records.length+1);
  const id=current.records.at(-1).id;
  await js(`document.querySelector('nav [data-page="calendar"]').click()`);
  assert.equal(await js('document.querySelectorAll(".day").length'),new Date(new Date().getFullYear(),new Date().getMonth()+1,0).getDate());
  await shot('calendar');
  await js(`document.querySelector('nav [data-page="stats"]').click()`);
  for(const n of [7,30,365]){await js(`document.querySelector('[data-period="${n}"]').click()`);assert.equal(await js('document.querySelectorAll("tbody tr").length'),n);}
  await shot('statistics');
  await js(`document.querySelector('nav [data-page="settings"]').click()`);
  await js(`document.querySelector('#goal').value='2300'; document.querySelector('#settings-form').requestSubmit()`);await wait(200);
  assert.equal((await js('window.water.getState()')).settings.goal,2300);
  await shot('settings');
  for(const placement of ['center','corner']){
    await js(`document.querySelector('#placement').value='${placement}'; document.querySelector('#preview').click()`);
    for(let i=0;i<30&&(!getReminder()||!getReminder().isVisible());i++)await wait(100);
    const win=getReminder();assert.ok(win&&win.isVisible());
    assert.equal(win.isAlwaysOnTop(),true);
    assert.ok((await win.webContents.executeJavaScript('document.body.innerText')).includes('这是提醒预览'));
    await shot(`reminder-${placement}`,win);
    await win.webContents.executeJavaScript('document.querySelector("#drink").click()');await wait(200);
    assert.equal((await js('window.water.getState()')).records.length,initial.records.length+1);
  }
  await js(`window.water.saveSettings(${JSON.stringify(initial.settings)})`);
  await js(`window.water.remove(${JSON.stringify(id)})`);
  trigger(); await wait(400);
  const realReminder=getReminder();
  await realReminder.webContents.executeJavaScript('document.querySelector("#drink").click()'); await wait(200);
  const afterDrink=await js('window.water.getState()');
  assert.equal(afterDrink.records.length,initial.records.length+1);
  assert.equal(afterDrink.records.at(-1).amount,250);
  assert.equal(getReminder(),null);
  await js(`window.water.remove(${JSON.stringify(afterDrink.records.at(-1).id)})`);
  trigger(); await wait(400);
  await getReminder().webContents.executeJavaScript('document.querySelector("#later").click()');await wait(200);
  assert.ok(Math.abs(getClock().due-Date.now()-600000)<2000);
  trigger(); await wait(400);
  block('smoke-display',true);await wait(100);assert.equal(getReminder(),null);
  block('smoke-display',false);
  assert.ok(Math.abs(getClock().due-Date.now()-initial.settings.interval*60000)<2000);
  // 使用真实系统计时器等待一分钟，覆盖从后台到期到弹窗显示的完整链路。
  await js(`window.water.saveSettings(${JSON.stringify({...initial.settings,interval:1,enabled:true,stopAtGoal:false,start:'00:00',end:'00:00'})})`);
  const scheduledDue=getClock().due;
  mainWindow.hide();
  console.log('WAITING_REAL_TIMER: 后台等待一分钟到期，期间重复发送亮屏状态');
  while(Date.now()<scheduledDue-2000){block('display',false);await wait(1000);}
  assert.equal(getClock().due,scheduledDue);
  mainWindow.show();mainWindow.setFullScreen(true);mainWindow.focus();
  for(let i=0;i<70&&(!getReminder()||!getReminder().isVisible());i++)await wait(100);
  const scheduled=getReminder();assert.ok(scheduled&&scheduled.isVisible(),'真实定时器到期必须显示提醒');
  assert.equal(scheduled.isAlwaysOnTop(),true);
  assert.equal(scheduled.isFocused(),true,'全屏主窗口上方应主动显示提醒并获取焦点');
  await shot('scheduled-reminder',scheduled);
  await scheduled.webContents.executeJavaScript('document.querySelector("#close").click()');
  mainWindow.setFullScreen(false);
  await js(`window.water.saveSettings(${JSON.stringify(initial.settings)})`);
  console.log('REAL_TIMER_OK: 一分钟后台计时、重复亮屏、全屏窗口前台置顶');
  mainWindow.close();assert.equal(mainWindow.isDestroyed(),false);assert.equal(mainWindow.isVisible(),false);
  console.log('UI_CHECKS_OK: 记录、日历、三种统计范围、设置保存、两种提醒预览、真实提醒记账、稍后提醒、电源状态关闭弹窗、托盘关闭行为');
}
module.exports={check};

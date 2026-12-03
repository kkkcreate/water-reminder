const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULTS, dateKey, parseDate, inWindow, goalFor, summarize, ReminderClock, validateSettings } = require('../src/domain');
const { Store } = require('../src/store');
test('重复亮屏通知不会无限延后到期时间',()=>{
  const t=new Date(2026,5,1,10).getTime(),c=new ReminderClock({...DEFAULTS,interval:1},t);
  for(let i=1;i<=5;i++){assert.equal(c.block('display',false,t+i*10000),false);assert.equal(c.tick(t+i*10000,0,2000),false);}
  assert.equal(c.due,t+60000);assert.equal(c.tick(t+60000,0,2000),true);
});
test('相同阻塞通知幂等，真实恢复只重置一次',()=>{
  const t=new Date(2026,5,1,10).getTime(),c=new ReminderClock({...DEFAULTS,interval:1},t);
  assert.equal(c.block('display',true,t),true);assert.equal(c.block('display',true,t+1000),false);
  assert.equal(c.block('display',false,t+2000),true);assert.equal(c.block('display',false,t+3000),false);
  assert.equal(c.due,t+62000);
});
test('日期采用本地日历，拒绝不存在的日期',()=>{assert.equal(dateKey(new Date(2026,0,1,0,1)),'2026-01-01');assert.throws(()=>parseDate('2026-02-30'));assert.equal(dateKey(parseDate('2024-02-29')),'2024-02-29');});
test('提醒时段支持普通、跨午夜、全天和结束边界',()=>{const at=(h,m=0)=>new Date(2026,5,1,h,m);assert.ok(inWindow(at(8),DEFAULTS));assert.ok(!inWindow(at(22),DEFAULTS));const s={...DEFAULTS,start:'22:00',end:'07:00'};assert.ok(inWindow(at(23),s));assert.ok(inWindow(at(6),s));assert.ok(!inWindow(at(7),s));assert.ok(inWindow(at(12),{...s,start:'07:00'}));});
test('定时触发一次，饮水和稍后提醒重新计时',()=>{const t=new Date(2026,5,1,10).getTime(),c=new ReminderClock({...DEFAULTS,interval:1},t);assert.equal(c.tick(t+59000,0,2000),false);assert.equal(c.tick(t+60000,0,2000),true);assert.equal(c.tick(t+61000,0,2000),false);c.reset(t+61000,10);assert.equal(c.due,t+661000);});
test('息屏与锁屏叠加，全部恢复后重新等待完整间隔',()=>{const t=new Date(2026,5,1,10).getTime(),c=new ReminderClock({...DEFAULTS,interval:1},t);c.block('display',true,t);c.block('lock',true,t);c.block('display',false,t+60000);assert.equal(c.tick(t+61000,0,2000),false);c.block('lock',false,t+62000);assert.equal(c.tick(t+121000,0,2000),false);assert.equal(c.tick(t+122000,0,2000),true);});
test('休眠、时钟跳变、目标达成与禁用不会补弹',()=>{const t=new Date(2026,5,1,10).getTime(),c=new ReminderClock({...DEFAULTS,interval:1},t);assert.equal(c.tick(t+3600000,0,2000),false);assert.equal(c.tick(t+3660000,2000,2000),false);assert.equal(c.tick(t,0,2000),false);c.settings.enabled=false;assert.equal(c.tick(t+60000,0,2000),false);});
test('历史目标与统计边界、零记录日期',()=>{const data={goals:{'2026-01-01':2000,'2026-01-03':2500},records:[{day:'2026-01-01',amount:2000},{day:'2026-01-03',amount:500}]};assert.equal(goalFor(data,'2026-01-02'),2000);assert.equal(goalFor(data,'2025-12-31'),null);const s=summarize(data,7,new Date(2026,0,3));assert.equal(s.total,2500);assert.equal(s.tracked,3);assert.equal(s.average,833);assert.equal(s.achieved,1);assert.equal(s.days.length,7);});
test('验证输入边界和非整数',()=>{for(const goal of [0,-1,NaN,2000.5,'2000'])assert.throws(()=>validateSettings({...DEFAULTS,goal}));assert.throws(()=>validateSettings({...DEFAULTS,start:'25:00'}));});
test('记录持久化、删除、备份恢复和历史补记',t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'water-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const s=new Store(dir);s.add(250);s.add(150,'2025-01-02');assert.equal(s.data.records.length,2);assert.equal(new Store(dir).data.records.length,2);assert.equal(goalFor(s.data,'2025-01-02'),2000);assert.throws(()=>s.add(0));assert.throws(()=>s.add(200,'2999-01-01'));s.remove(s.data.records[1].id);assert.equal(s.data.records.length,1);fs.writeFileSync(s.file,'bad');const recovered=new Store(dir);assert.equal(recovered.recovered,true);assert.equal(recovered.data.records.length,2);});
test('写盘失败时回滚内存记录',t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'water-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const s=new Store(dir);s.save=()=>{throw new Error('模拟磁盘故障');};assert.throws(()=>s.add(250));assert.equal(s.data.records.length,0);});

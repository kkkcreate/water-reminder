const DEFAULTS = Object.freeze({ goal: 2000, interval: 60, enabled: true, placement: 'center', start: '08:00', end: '22:00', stopAtGoal: true, autoStart: false });
function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function parseDate(key) {
  if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new Error('日期格式不正确');
  const d = new Date(`${key}T12:00:00`);
  if (!Number.isFinite(d.getTime()) || dateKey(d) !== key) throw new Error('日期无效');
  return d;
}
function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${label}应为 ${min}–${max} 的整数`);
  return value;
}
function validateSettings(value) {
  const s = { ...DEFAULTS, ...value };
  integer(s.goal, 100, 10000, '每日目标'); integer(s.interval, 1, 240, '提醒间隔');
  if (!['center', 'corner'].includes(s.placement)) throw new Error('提醒位置无效');
  for (const k of ['enabled', 'stopAtGoal', 'autoStart']) if (typeof s[k] !== 'boolean') throw new Error('设置类型无效');
  for (const k of ['start', 'end']) if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s[k])) throw new Error('提醒时段无效');
  return Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, s[k]]));
}
function inWindow(now, settings) {
  const minute = now.getHours() * 60 + now.getMinutes();
  const toMinute = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const a = toMinute(settings.start), b = toMinute(settings.end);
  return a === b || (a < b ? minute >= a && minute < b : minute >= a || minute < b);
}
function totalFor(data, day) { return data.records.filter(r => r.day === day).reduce((sum, r) => sum + r.amount, 0); }
function goalFor(data, day) {
  const effective = Object.keys(data.goals).filter(k => k <= day).sort().at(-1);
  return effective ? data.goals[effective] : null;
}
function summarize(data, count, now = new Date()) {
  const days = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now); d.setDate(d.getDate() - i);
    const key = dateKey(d), goal = goalFor(data, key), amount = totalFor(data, key);
    days.push({ day: key, amount, goal, met: goal !== null && amount >= goal });
  }
  const tracked = days.filter(d => d.goal !== null);
  const total = days.reduce((s, d) => s + d.amount, 0);
  return { days, total, average: tracked.length ? Math.round(total / tracked.length) : 0, achieved: tracked.filter(d => d.met).length, tracked: tracked.length };
}
class ReminderClock {
  constructor(settings, now = Date.now()) { this.settings = settings; this.blockers = new Set(); this.reset(now); }
  reset(now = Date.now(), minutes = this.settings.interval) { this.due = now + minutes * 60000; this.lastTick = now; }
  block(reason, value, now = Date.now()) {
    // 重复的亮屏或解锁通知不应推迟已经安排好的提醒。
    if (this.blockers.has(reason) === value) return false;
    if (value) this.blockers.add(reason); else this.blockers.delete(reason);
    this.reset(now); return true;
  }
  tick(now, total, goal) {
    // 时钟跳变或系统长时间暂停后重新计时，避免堆积过期提醒。
    if (now - this.lastTick > 90000 || now < this.lastTick) this.reset(now);
    this.lastTick = now;
    if (!this.settings.enabled || this.blockers.size || !inWindow(new Date(now), this.settings) || (this.settings.stopAtGoal && total >= goal)) { this.due = now + this.settings.interval * 60000; return false; }
    if (now < this.due) return false;
    this.reset(now); return true;
  }
}
module.exports = { DEFAULTS, dateKey, parseDate, integer, validateSettings, inWindow, totalFor, goalFor, summarize, ReminderClock };

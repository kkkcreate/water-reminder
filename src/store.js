const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DEFAULTS, dateKey, parseDate, integer, validateSettings } = require('./domain');
class Store {
  constructor(directory) {
    fs.mkdirSync(directory, { recursive: true });
    this.file = path.join(directory, 'water-data.json');
    this.recovered = false;
    const fresh = () => ({ version: 1, settings: { ...DEFAULTS }, goals: { [dateKey()]: DEFAULTS.goal }, records: [] });
    if (fs.existsSync(this.file)) {
      try { this.data = this.validate(JSON.parse(fs.readFileSync(this.file, 'utf8'))); }
      catch (error) {
        fs.copyFileSync(this.file, `${this.file}.damaged-${Date.now()}`);
        if (!fs.existsSync(`${this.file}.bak`)) throw new Error('数据文件损坏，已保留原文件。请从备份恢复后重启。');
        this.data = this.validate(JSON.parse(fs.readFileSync(`${this.file}.bak`, 'utf8'))); this.recovered = true;
        fs.copyFileSync(`${this.file}.bak`, this.file);
      }
    } else { this.data = fresh(); this.save(); }
  }
  validate(data) {
    if (data.version !== 1 || !Array.isArray(data.records) || !data.goals || typeof data.goals !== 'object' || Array.isArray(data.goals) || !Object.keys(data.goals).length) throw new Error('数据格式无效');
    data.settings = validateSettings(data.settings);
    for (const [day, goal] of Object.entries(data.goals)) { parseDate(day); integer(goal, 100, 10000, '目标'); }
    const ids = new Set();
    for (const r of data.records) { parseDate(r.day); integer(r.amount, 1, 5000, '饮水量'); if (typeof r.id !== 'string' || ids.has(r.id) || !Number.isFinite(Date.parse(r.at))) throw new Error('记录无效'); ids.add(r.id); }
    return data;
  }
  save() {
    const temp = `${this.file}.tmp`;
    const fd = fs.openSync(temp, 'w');
    try { fs.writeFileSync(fd, JSON.stringify(this.data, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, `${this.file}.bak`);
    fs.renameSync(temp, this.file);
  }
  mutate(fn) {
    const previous = structuredClone(this.data);
    try { fn(); this.save(); } catch (e) { this.data = previous; throw e; }
    return this.data;
  }
  add(amount, day = dateKey()) {
    integer(amount, 1, 5000, '饮水量'); parseDate(day);
    if (day > dateKey()) throw new Error('不能记录未来的饮水量');
    return this.mutate(() => {
      if (day < Object.keys(this.data.goals).sort()[0]) this.data.goals[day] = this.data.settings.goal;
      this.data.records.push({ id: crypto.randomUUID(), amount, day, at: new Date().toISOString() });
    });
  }
  remove(id) { if (!this.data.records.some(r => r.id === id)) throw new Error('记录不存在'); return this.mutate(() => { this.data.records = this.data.records.filter(r => r.id !== id); }); }
  settings(value) { const s = validateSettings(value); return this.mutate(() => { this.data.settings = s; this.data.goals[dateKey()] = s.goal; }); }
}
module.exports = { Store };

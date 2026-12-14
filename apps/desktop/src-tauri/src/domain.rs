use chrono::{Local, NaiveDate, Timelike};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Write,
    path::PathBuf,
};

pub fn today() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}
pub fn now() -> i64 {
    Local::now().timestamp_millis()
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub goal: u32,
    pub interval: u32,
    pub enabled: bool,
    pub placement: String,
    pub start: String,
    pub end: String,
    pub stop_at_goal: bool,
    pub auto_start: bool,
    #[serde(default = "default_close_action")]
    pub close_action: String,
    #[serde(default = "default_quick_amounts")]
    pub quick_amounts: Vec<u32>,
}
fn default_close_action() -> String {
    "tray".into()
}
fn default_quick_amounts() -> Vec<u32> {
    vec![450, 500]
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            goal: 2000,
            interval: 60,
            enabled: true,
            placement: "center".into(),
            start: "08:00".into(),
            end: "22:00".into(),
            stop_at_goal: true,
            auto_start: false,
            close_action: default_close_action(),
            quick_amounts: default_quick_amounts(),
        }
    }
}
fn minute(s: &str) -> Result<u32, String> {
    let p: Vec<_> = s.split(':').collect();
    if p.len() != 2 || s.len() != 5 {
        return Err("时间格式无效".into());
    }
    let h = p[0].parse::<u32>().map_err(|_| "时间无效")?;
    let m = p[1].parse::<u32>().map_err(|_| "时间无效")?;
    if h > 23 || m > 59 {
        return Err("时间无效".into());
    }
    Ok(h * 60 + m)
}
impl Settings {
    pub fn validate(&self) -> Result<(), String> {
        if !["tray", "exit"].contains(&self.close_action.as_str())
            || self.quick_amounts.len() != 2
            || self.quick_amounts.iter().any(|n| !(1..=5000).contains(n))
        {
            return Err("关闭方式或快捷饮水量无效".into());
        }
        if !(100..=10000).contains(&self.goal) || !(1..=240).contains(&self.interval) {
            return Err("目标或提醒间隔超出范围".into());
        }
        if !["center", "corner"].contains(&self.placement.as_str()) {
            return Err("提醒位置无效".into());
        }
        minute(&self.start)?;
        minute(&self.end)?;
        Ok(())
    }
    pub fn at_minute(&self, m: u32) -> bool {
        let a = minute(&self.start).unwrap_or(0);
        let b = minute(&self.end).unwrap_or(0);
        a == b
            || if a < b {
                m >= a && m < b
            } else {
                m >= a || m < b
            }
    }
    pub fn in_window(&self) -> bool {
        let t = Local::now();
        self.at_minute(t.hour() * 60 + t.minute())
    }
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Record {
    pub id: String,
    pub amount: u32,
    pub day: String,
    pub at: String,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Data {
    pub version: u32,
    #[serde(default)]
    pub revision: i64,
    pub settings: Settings,
    pub goals: BTreeMap<String, u32>,
    pub records: Vec<Record>,
}
impl Data {
    pub fn pending_records(&self, cloud: &Data) -> Vec<Record> {
        let ids: BTreeSet<_> = cloud.records.iter().map(|r| &r.id).collect();
        self.records
            .iter()
            .filter(|r| !ids.contains(&r.id))
            .cloned()
            .collect()
    }
    pub fn fresh() -> Self {
        Self {
            version: 1,
            revision: 0,
            settings: Settings::default(),
            goals: BTreeMap::from([(today(), 2000)]),
            records: vec![],
        }
    }
    pub fn validate(&self) -> Result<(), String> {
        self.settings.validate()?;
        if self.version != 1 || self.goals.is_empty() {
            return Err("备份版本或目标无效".into());
        }
        for (d, g) in &self.goals {
            date(d)?;
            if !(100..=10000).contains(g) {
                return Err("历史目标无效".into());
            }
        }
        let mut ids = BTreeSet::new();
        for r in &self.records {
            date(&r.day)?;
            if !(1..=5000).contains(&r.amount)
                || !ids.insert(&r.id)
                || chrono::DateTime::parse_from_rfc3339(&r.at).is_err()
            {
                return Err("饮水记录无效".into());
            }
        }
        Ok(())
    }
    pub fn total(&self, d: &str) -> u64 {
        self.records
            .iter()
            .filter(|r| r.day == d)
            .map(|r| r.amount as u64)
            .sum()
    }
    pub fn goal(&self, d: &str) -> u32 {
        self.goals
            .range(..=d.to_string())
            .next_back()
            .map(|(_, g)| *g)
            .unwrap_or(self.settings.goal)
    }
    pub fn add(&mut self, amount: u32, day: String) -> Result<(), String> {
        date(&day)?;
        if !(1..=5000).contains(&amount) || day > today() {
            return Err("饮水量或日期无效".into());
        }
        if self.goals.keys().next().is_some_and(|first| day < *first) {
            self.goals.insert(day.clone(), self.settings.goal);
        }
        self.records.push(Record {
            id: uuid::Uuid::new_v4().to_string(),
            amount,
            day,
            at: Local::now().to_rfc3339(),
        });
        Ok(())
    }
}
pub fn date(s: &str) -> Result<(), String> {
    let d = NaiveDate::parse_from_str(s, "%Y-%m-%d").map_err(|_| "日期无效")?;
    if d.format("%Y-%m-%d").to_string() != s {
        return Err("日期格式无效".into());
    }
    Ok(())
}
pub struct Store {
    pub data: Data,
    pub file: PathBuf,
    pub recovered: bool,
}
impl Store {
    pub fn load(dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let file = dir.join("water-data.json");
        let read = |p: &PathBuf| -> Result<Data, String> {
            let d: Data = serde_json::from_slice(&fs::read(p).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            d.validate()?;
            Ok(d)
        };
        let mut recovered = false;
        let data = if file.exists() {
            match read(&file) {
                Ok(d) => d,
                Err(_) => {
                    fs::copy(
                        &file,
                        dir.join(format!("water-data.json.damaged-{}", now())),
                    )
                    .map_err(|e| e.to_string())?;
                    let bak = dir.join("water-data.json.bak");
                    let d = read(&bak).map_err(|_| "数据损坏且备份不可用，原文件已保留")?;
                    fs::copy(bak, &file).map_err(|e| e.to_string())?;
                    recovered = true;
                    d
                }
            }
        } else {
            Data::fresh()
        };
        let s = Self {
            data,
            file,
            recovered,
        };
        if !s.file.exists() {
            s.save(&s.data)?;
        }
        Ok(s)
    }
    pub fn save(&self, data: &Data) -> Result<(), String> {
        let temp = self.file.with_extension("json.tmp");
        let mut f = fs::File::create(&temp).map_err(|e| e.to_string())?;
        f.write_all(&serde_json::to_vec_pretty(data).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
        drop(f);
        if self.file.exists() {
            fs::copy(&self.file, self.file.with_extension("json.bak"))
                .map_err(|e| e.to_string())?;
        }
        crate::platform::replace(&temp, &self.file)
    }
    pub fn commit(&mut self, data: Data) -> Result<(), String> {
        data.validate()?;
        self.save(&data)?;
        self.data = data;
        Ok(())
    }
}
pub struct Clock {
    pub due: i64,
    pub last: i64,
    pub blockers: BTreeSet<String>,
}
impl Clock {
    pub fn new(s: &Settings) -> Self {
        let t = now();
        Self {
            due: t + s.interval as i64 * 60000,
            last: t,
            blockers: BTreeSet::new(),
        }
    }
    pub fn reset(&mut self, minutes: u32) {
        self.last = now();
        self.due = self.last + minutes as i64 * 60000;
    }
    pub fn block(&mut self, reason: &str, value: bool, minutes: u32) {
        if self.blockers.contains(reason) == value {
            return;
        }
        if value {
            self.blockers.insert(reason.into());
        } else {
            self.blockers.remove(reason);
        }
        self.reset(minutes);
    }
    pub fn tick(&mut self, t: i64, s: &Settings, met: bool) -> bool {
        if t < self.last || t - self.last > 90000 {
            self.due = t + s.interval as i64 * 60000;
        }
        self.last = t;
        if !s.enabled || !s.in_window() || !self.blockers.is_empty() || (s.stop_at_goal && met) {
            self.due = t + s.interval as i64 * 60000;
            return false;
        }
        if t >= self.due {
            self.due = t + s.interval as i64 * 60000;
            return true;
        }
        false
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_roundtrip() {
        let mut d = Data::fresh();
        d.add(450, today()).unwrap();
        let json = serde_json::to_string(&d).unwrap();
        assert!(json.contains("stopAtGoal"));
        let d: Data = serde_json::from_str(&json).unwrap();
        d.validate().unwrap();
        assert_eq!(d.total(&today()), 450);
    }
    #[test]
    fn validation() {
        assert!(date("2026-02-30").is_err());
        assert!(date("2024-02-29").is_ok());
        assert!(Data::fresh().add(0, today()).is_err());
        assert!(Data::fresh().add(450, "2999-01-01".into()).is_err());
    }
    #[test]
    fn overnight() {
        let mut s = Settings::default();
        s.start = "22:00".into();
        s.end = "07:00".into();
        assert!(s.at_minute(23 * 60));
        assert!(s.at_minute(6 * 60));
        assert!(!s.at_minute(7 * 60));
    }
    #[test]
    fn duplicates_and_resume() {
        let s = Settings::default();
        let mut c = Clock::new(&s);
        let due = c.due;
        c.block("display", false, 60);
        assert_eq!(c.due, due);
        c.block("display", true, 60);
        c.block("lock", true, 60);
        c.block("display", false, 60);
        assert!(c.blockers.contains("lock"));
    }
    #[test]
    fn due_and_sleep() {
        let mut s = Settings::default();
        s.start = "00:00".into();
        s.end = "00:00".into();
        s.interval = 1;
        let mut c = Clock::new(&s);
        assert!(c.tick(c.due, &s, false));
        assert!(!c.tick(c.due, &s, true));
        assert!(!c.tick(c.last + 3600000, &s, false));
    }
    #[test]
    fn persist() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut s = Store::load(dir.clone()).unwrap();
        let mut d = s.data.clone();
        d.add(500, today()).unwrap();
        s.commit(d).unwrap();
        assert_eq!(Store::load(dir.clone()).unwrap().data.total(&today()), 500);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn pending_migration_and_preferences() {
        let mut local = Data::fresh();
        local.add(450, today()).unwrap();
        local.add(500, today()).unwrap();
        let mut cloud = local.clone();
        cloud.records.pop();
        assert_eq!(local.pending_records(&cloud).len(), 1);
        assert_eq!(local.pending_records(&local).len(), 0);
        cloud.records.clear();
        assert_eq!(local.pending_records(&cloud).len(), 2);
        let mut old = serde_json::to_value(&local.settings).unwrap();
        old.as_object_mut().unwrap().remove("closeAction");
        old.as_object_mut().unwrap().remove("quickAmounts");
        let mut settings: Settings = serde_json::from_value(old).unwrap();
        assert_eq!(settings.close_action, "tray");
        assert_eq!(settings.quick_amounts, vec![450, 500]);
        settings.close_action = "exit".into();
        settings.quick_amounts = vec![300, 650];
        assert!(settings.validate().is_ok());
        settings.quick_amounts[0] = 0;
        assert!(settings.validate().is_err());
    }
    #[test]
    fn damaged_file_restores_previous_backup() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut s = Store::load(dir.clone()).unwrap();
        let mut d = s.data.clone();
        d.add(450, today()).unwrap();
        s.commit(d.clone()).unwrap();
        d.add(500, today()).unwrap();
        s.commit(d).unwrap();
        fs::write(&s.file, b"broken").unwrap();
        let restored = Store::load(dir.clone()).unwrap();
        assert!(restored.recovered);
        assert_eq!(restored.data.total(&today()), 450);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn write_failure_keeps_memory() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut s = Store::load(dir.clone()).unwrap();
        fs::create_dir(s.file.with_extension("json.tmp")).unwrap();
        let mut d = s.data.clone();
        d.add(450, today()).unwrap();
        assert!(s.commit(d).is_err());
        assert_eq!(s.data.total(&today()), 0);
        fs::remove_dir_all(dir).unwrap();
    }
}

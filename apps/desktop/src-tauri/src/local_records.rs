use crate::{publish, Shared, State};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::Manager;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Operation {
    List,
    Remove { id: String, revision: i64 },
    Clear { count: usize, revision: i64 },
}

impl State {
    pub(super) fn manage_local_records(&mut self, operation: Operation) -> Result<Value, String> {
        // 登录期间 store.data 是账户数据，本机记录只从登录前的独立副本读取。
        let local = if self.session.is_some() {
            self.local_data.as_ref().ok_or("本地数据不可用")?
        } else {
            &self.store.data
        };
        let changed = "本地记录已变化，请重新查看后再操作";
        if matches!(operation, Operation::List) {
            return Ok(json!({"records":local.records,"revision":local.revision}));
        }
        let mut next = local.clone();
        let clear = matches!(operation, Operation::Clear { .. });
        match operation {
            Operation::Remove { id, revision } if revision == local.revision => {
                next.records.retain(|record| record.id != id);
                if next.records.len() == local.records.len() {
                    return Err(changed.into());
                }
            }
            Operation::Clear { count, revision }
                if revision == local.revision && count == local.records.len() && count > 0 =>
            {
                next.records.clear();
            }
            _ => return Err(changed.into()),
        }
        next.revision = local.revision.checked_add(1).ok_or("本地数据版本无效")?;
        next.validate()?;
        self.store.save(&next)?;
        if self.session.is_some() {
            self.local_data = Some(next);
        } else {
            self.store.data = next;
        }
        // 清空时同步更新自动恢复用的副本，防止恢复后重新出现旧记录。
        if clear {
            let saved = self.local_data.as_ref().unwrap_or(&self.store.data);
            self.store
                .save(saved)
                .map_err(|_| "记录已清空，自动备份更新失败")?;
        }
        Ok(Value::Null)
    }
}

#[tauri::command]
pub async fn local_records(app: tauri::AppHandle, operation: Operation) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let changed = !matches!(operation, Operation::List);
        let result = app
            .state::<Shared>()
            .lock()
            .unwrap()
            .manage_local_records(operation);
        if changed {
            publish(&app);
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

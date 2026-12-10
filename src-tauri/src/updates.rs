use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use std::time::Duration;
use tauri::{Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct Updates {
    busy: AtomicBool,
    pending: Mutex<Option<Update>>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
}
struct Busy<'a>(&'a AtomicBool);
impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}
impl Updates {
    fn start(&self) -> Result<Busy<'_>, String> {
        self.busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|_| "正在处理更新，请稍候".to_string())?;
        Ok(Busy(&self.busy))
    }
}
fn server(app: &tauri::AppHandle) -> Result<String, String> {
    let state = app.state::<crate::Shared>();
    let state = state.lock().map_err(|_| "无法读取配置")?;
    let base = crate::config::server_url(&state.store.file.with_file_name("client-config.json"))?;
    if !base.starts_with("https://") {
        return Err("软件更新需要 HTTPS 连接".into());
    }
    Ok(base)
}
fn valid_installer(version: &str, url: &str) -> bool {
    version.split('.').count()==3 && version.split('.').all(|part| !part.is_empty() && part.chars().all(|c|c.is_ascii_digit())) &&
        url==format!("https://github.com/kkkcreate/water-reminder/releases/download/v{version}/qingyin-{version}-windows-x64.msi")
}
#[tauri::command]
pub fn update_status(app: tauri::AppHandle, state: tauri::State<'_, Updates>) -> Value {
    json!({"currentVersion":app.package_info().version.to_string(),"ready":state.ready.lock().unwrap().is_some(),"busy":state.busy.load(Ordering::SeqCst)})
}
#[tauri::command]
pub async fn check_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, Updates>,
) -> Result<Value, String> {
    let _busy = state.start()?;
    let _ = rustls::crypto::ring::default_provider().install_default();
    let base = server(&app)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "无法创建更新连接")?;
    let response = client
        .get(format!("{base}/api/releases/desktop"))
        .send()
        .await
        .map_err(|_| "检查更新失败，请检查网络后重试")?;
    if !response.status().is_success() {
        return Err("版本服务暂不可用，请稍后重试".into());
    }
    let latest: Value = response.json().await.map_err(|_| "版本信息格式无效")?;
    let version = latest["version"].as_str().ok_or("版本信息无效")?;
    if !valid_installer(version, latest["url"].as_str().unwrap_or("")) {
        return Err("安装包来源无效".into());
    }
    let update = app
        .updater_builder()
        .endpoints(vec![format!("{base}/api/updates/windows-x86_64")
            .parse()
            .map_err(|_| "更新地址无效")?])
        .map_err(|_| "更新配置无效")?
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "更新组件初始化失败")?
        .check()
        .await
        .map_err(|_| "检查更新失败，请检查网络后重试")?;
    if let Some(ref update) = update {
        if update.version != version
            || !valid_installer(&update.version, update.download_url.as_str())
        {
            return Err("版本信息发生变化，请重新检查".into());
        }
    }
    let available = update.is_some();
    *state.pending.lock().unwrap() = update;
    *state.ready.lock().unwrap() = None;
    Ok(
        json!({"currentVersion":app.package_info().version.to_string(),"latest":latest,"available":available,"ready":false}),
    )
}
#[tauri::command]
pub async fn download_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, Updates>,
) -> Result<(), String> {
    let _busy = state.start()?;
    let update = state
        .pending
        .lock()
        .unwrap()
        .clone()
        .ok_or("请先检查更新")?;
    let mut downloaded = 0u64;
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                let _ = app.emit(
                    "update-progress",
                    json!({"downloaded":downloaded,"total":total}),
                );
            },
            || {},
        )
        .await
        .map_err(|_| "下载或签名校验失败，未安装更新，请重试")?;
    // 安装器仅使用官方组件已验证签名的内存数据，不接受前端传入路径或内容。
    *state.ready.lock().unwrap() = Some((update, bytes));
    Ok(())
}
#[tauri::command]
pub fn install_update(state: tauri::State<'_, Updates>) -> Result<(), String> {
    let _busy = state.start()?;
    let ready = state.ready.lock().unwrap();
    let (update, bytes) = ready.as_ref().ok_or("请先下载并验证更新")?;
    update
        .install(bytes)
        .map_err(|_| "无法启动安装程序，请重试或下载安装包".to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn installer_requires_exact_release_origin() {
        let url="https://github.com/kkkcreate/water-reminder/releases/download/v3.4.0/qingyin-3.4.0-windows-x64.msi";
        assert!(valid_installer("3.4.0", url));
        assert!(!valid_installer("3.5.0", url));
        assert!(!valid_installer(
            "3.4.0",
            &url.replace("github.com", "github.com.evil.test")
        ));
        assert!(!valid_installer("../3.4.0", url));
        assert!(!valid_installer("3.4.0", &url.replace("https:", "http:")));
    }
    #[test]
    fn only_one_update_operation_at_a_time() {
        let state = Updates::default();
        let guard = state.start().unwrap();
        assert!(state.start().is_err());
        drop(guard);
        assert!(state.start().is_ok());
    }
}

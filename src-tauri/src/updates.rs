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
fn installer_suffix() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos-arm64.app.tar.gz"
    } else {
        "windows-x64.msi"
    }
}
fn update_target() -> &'static str {
    if cfg!(target_os = "macos") {
        "darwin-aarch64"
    } else {
        "windows-x86_64"
    }
}
fn valid_installer(version: &str, url: &str) -> bool {
    semver::Version::parse(version).is_ok_and(|v| v.pre.is_empty() && v.build.is_empty())
        && url == release_url(version, installer_suffix())
}
fn release_url(version: &str, suffix: &str) -> String {
    let prefix = if cfg!(target_os = "macos") {
        "macos-v"
    } else {
        "v"
    };
    format!("https://github.com/kkkcreate/water-reminder/releases/download/{prefix}{version}/qingyin-{version}-{suffix}")
}
fn release_details(raw: &Value) -> Result<Option<Value>, String> {
    let version = raw["version"].as_str().ok_or("版本信息无效")?;
    let parsed = semver::Version::parse(version).map_err(|_| "版本信息无效")?;
    if !parsed.pre.is_empty() || !parsed.build.is_empty() {
        return Err("版本信息无效".into());
    }
    // 旧后台忽略平台参数并只返回 Windows 元数据。Mac 首次上线前不展示该版本。
    if cfg!(target_os = "macos") && raw.get("platform").is_none() {
        return Ok(None);
    }
    if raw
        .get("platform")
        .is_some_and(|platform| platform != std::env::consts::OS)
    {
        return Err("更新平台不匹配".into());
    }
    let suffix = if cfg!(target_os = "macos") {
        "macos-arm64.dmg"
    } else {
        "windows-x64.msi"
    };
    if raw["url"].as_str() != Some(release_url(version, suffix).as_str()) {
        return Err("安装包来源无效".into());
    }
    // WebView 只需要版本与日期。更新包由原生更新器按本机平台验证和下载。
    Ok(Some(
        json!({"version": version, "publishedAt": raw["publishedAt"]}),
    ))
}
fn preference_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let shared = app.state::<crate::Shared>();
    let state = shared.lock().map_err(|_| "无法读取更新设置")?;
    Ok(state.store.file.with_file_name("update-settings.json"))
}
fn version_notice(file: &std::path::Path, current: &str) -> Result<Option<String>, String> {
    let previous = std::fs::read_to_string(file).ok();
    if let Some(ref previous) = previous {
        if let (Ok(old), Ok(new)) = (
            semver::Version::parse(previous.trim()),
            semver::Version::parse(current),
        ) {
            if new > old {
                return Ok(Some(previous.trim().into()));
            }
        }
    }
    std::fs::write(file, current).map_err(|_| "无法保存版本状态".to_string())?;
    Ok(None)
}
fn installed_release_notes(current: &str) -> Vec<String> {
    // 说明随安装包编译，离线也能展示，避免误用服务器上更高版本的内容。
    #[cfg(target_os = "macos")]
    let notes = include_str!("../../config/release-notes.macos.json");
    #[cfg(target_os = "windows")]
    let notes = include_str!("../../config/release-notes.json");
    let release: Value = serde_json::from_str(notes).expect("内置更新说明格式无效");
    if release["version"].as_str() != Some(current) {
        return Vec::new();
    }
    release["notes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|note| note.as_str().map(str::to_owned))
        .collect()
}
pub fn should_open_after_update(file: &std::path::Path, current: &str) -> bool {
    // 兼容旧版更新器沿用 --autostart：更新后必须打开主窗口供用户查看日志。
    if std::fs::read_to_string(file.with_file_name("pending-update.txt"))
        .ok()
        .is_some_and(|version| version.trim() == current)
    {
        return true;
    }
    let previous = std::fs::read_to_string(file.with_file_name("last-version.txt")).ok();
    match (
        previous.and_then(|value| semver::Version::parse(value.trim()).ok()),
        semver::Version::parse(current),
    ) {
        (Some(previous), Ok(current)) => current > previous,
        _ => false,
    }
}
#[tauri::command]
pub fn acknowledge_update(app: tauri::AppHandle) -> Result<(), String> {
    std::fs::write(
        preference_path(&app)?.with_file_name("last-version.txt"),
        app.package_info().version.to_string(),
    )
    .map_err(|_| "无法保存版本状态".to_string())?;
    let _ = std::fs::remove_file(preference_path(&app)?.with_file_name("pending-update.txt"));
    Ok(())
}
fn read_automatic(file: &std::path::Path) -> Result<bool, String> {
    let bytes = match std::fs::read(file) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(true),
        Err(_) => return Err("无法读取自动更新设置".into()),
    };
    let value: Value =
        serde_json::from_slice(&bytes).map_err(|_| "自动更新设置损坏，请重新设置")?;
    value["automatic"]
        .as_bool()
        .ok_or_else(|| "自动更新设置无效，请重新设置".into())
}
fn write_automatic(file: &std::path::Path, enabled: bool) -> Result<(), String> {
    let temp = file.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    std::fs::write(&temp, json!({"automatic": enabled}).to_string())
        .map_err(|_| "无法保存自动更新设置")?;
    if crate::platform::replace(&temp, file).is_err() {
        let _ = std::fs::remove_file(temp);
        return Err("无法更新设置，请检查数据目录权限".into());
    }
    Ok(())
}
#[tauri::command]
pub fn set_automatic_updates(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    write_automatic(&preference_path(&app)?, enabled)?;
    Ok(enabled)
}
#[tauri::command]
pub fn update_status(
    app: tauri::AppHandle,
    state: tauri::State<'_, Updates>,
) -> Result<Value, String> {
    let automatic = read_automatic(&preference_path(&app)?);
    let updated_from = version_notice(
        &preference_path(&app)?.with_file_name("last-version.txt"),
        &app.package_info().version.to_string(),
    )
    .ok()
    .flatten();
    Ok(
        json!({"updatedFrom":updated_from,"releaseNotes":installed_release_notes(&app.package_info().version.to_string()),"automatic":automatic.as_ref().copied().unwrap_or(false),"settingsError":automatic.err(),"currentVersion":app.package_info().version.to_string(),"ready":state.ready.lock().unwrap().is_some(),"busy":state.busy.load(Ordering::SeqCst)}),
    )
}
#[tauri::command]
pub async fn watch_release(
    app: tauri::AppHandle,
    version: String,
) -> Result<Option<String>, String> {
    semver::Version::parse(&version).map_err(|_| "版本格式无效")?;
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(28))
        .connect_timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "无法创建版本通知连接")?;
    let mut url = reqwest::Url::parse(&format!("{}/api/releases/watch", server(&app)?))
        .map_err(|_| "版本通知地址无效")?;
    url.query_pairs_mut()
        .append_pair(
            "platform",
            if cfg!(target_os = "macos") {
                "macos"
            } else {
                "desktop"
            },
        )
        .append_pair("version", &version);
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|_| "版本通知连接中断")?;
    if response.status() == reqwest::StatusCode::NO_CONTENT {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err("版本通知暂不可用".into());
    }
    let data: Value = response.json().await.map_err(|_| "版本通知格式无效")?;
    let version = data["version"].as_str().ok_or("版本通知缺少版本号")?;
    semver::Version::parse(version).map_err(|_| "版本通知格式无效")?;
    Ok(Some(version.into()))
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
        .get(format!(
            "{base}/api/releases/desktop?platform={}",
            std::env::consts::OS
        ))
        .send()
        .await
        .map_err(|_| "检查更新失败，请检查网络后重试")?;
    if !response.status().is_success() {
        return Err("版本服务暂不可用，请稍后重试".into());
    }
    let latest = if response.status() == reqwest::StatusCode::NO_CONTENT {
        None
    } else {
        let raw: Value = response.json().await.map_err(|_| "版本信息格式无效")?;
        release_details(&raw)?
    };
    let current = &app.package_info().version;
    let Some(latest) = latest else {
        *state.ready.lock().unwrap() = None;
        *state.pending.lock().unwrap() = None;
        return Ok(
            json!({"currentVersion":current.to_string(),"latest":null,"available":false,"ready":false}),
        );
    };
    let version = latest["version"].as_str().ok_or("版本信息无效")?;
    let update = app
        .updater_builder()
        .endpoints(vec![format!("{base}/api/updates/{}", update_target())
            .parse()
            .map_err(|_| "更新地址无效")?])
        .map_err(|_| "更新配置无效")?
        .timeout(Duration::from_secs(120))
        .restart_after_install(true)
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
    } else if semver::Version::parse(version).is_ok_and(|v| v > *current) {
        return Err("当前系统的签名更新暂未就绪，请稍后重试".into());
    }
    let available = update.is_some();
    // 同版本检查保留已验证的安装包；更新版本替换旧包，避免逐个版本安装。
    let mut downloaded = state.ready.lock().unwrap();
    let ready = available
        && downloaded
            .as_ref()
            .is_some_and(|(item, _)| item.version == version);
    if !ready {
        *downloaded = None;
    }
    *state.pending.lock().unwrap() = update;
    Ok(
        json!({"currentVersion":app.package_info().version.to_string(),"latest":latest,"available":available,"ready":ready}),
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
pub fn install_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, Updates>,
) -> Result<(), String> {
    let _busy = state.start()?;
    let ready = state.ready.lock().unwrap();
    let (update, bytes) = ready.as_ref().ok_or("请先下载并验证更新")?;
    // 在退出旧进程前保存版本，安装器重新启动应用后即使带开机参数也显示主窗口。
    let file = preference_path(&app)?.with_file_name("pending-update.txt");
    std::fs::write(&file, &update.version).map_err(|_| "无法保存更新重启状态".to_string())?;
    if update.install(bytes).is_err() {
        let _ = std::fs::remove_file(file);
        return Err("无法启动安装程序，请重试或下载安装包".into());
    }
    #[cfg(target_os = "macos")]
    app.restart();
    #[cfg(not(target_os = "macos"))]
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn updated_autostart_opens_main_until_acknowledged() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("water-data.json");
        assert!(!should_open_after_update(&file, "3.6.1"));
        std::fs::write(dir.join("last-version.txt"), "3.6.0").unwrap();
        assert!(should_open_after_update(&file, "3.6.1"));
        std::fs::write(dir.join("last-version.txt"), "3.6.1").unwrap();
        assert!(!should_open_after_update(&file, "3.6.1"));
        std::fs::write(dir.join("pending-update.txt"), "3.6.2").unwrap();
        assert!(!should_open_after_update(&file, "3.6.1"));
        std::fs::write(dir.join("pending-update.txt"), "3.6.1").unwrap();
        assert!(should_open_after_update(&file, "3.6.1"));
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn release_notes_match_installed_version() {
        let config: Value = serde_json::from_str(if cfg!(target_os = "macos") {
            include_str!("../tauri.macos.conf.json")
        } else {
            include_str!("../tauri.conf.json")
        })
        .unwrap();
        let notes = installed_release_notes(config["version"].as_str().unwrap());
        assert!(!notes.is_empty(), "发布版本必须包含对应更新说明");
        assert!(notes.iter().all(|note| !note.trim().is_empty()));
        assert!(installed_release_notes("0.0.0").is_empty());
    }
    #[test]
    fn update_notice_only_after_upgrade() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("last-version.txt");
        assert_eq!(version_notice(&file, "3.5.0").unwrap(), None);
        assert_eq!(version_notice(&file, "3.5.0").unwrap(), None);
        assert_eq!(
            version_notice(&file, "3.5.1").unwrap(),
            Some("3.5.0".into())
        );
        std::fs::write(&file, "3.5.1").unwrap();
        assert_eq!(version_notice(&file, "3.5.1").unwrap(), None);
        assert_eq!(version_notice(&file, "3.5.0").unwrap(), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn automatic_updates_persist_and_corruption_does_not_enable_them() {
        let dir =
            std::env::temp_dir().join(format!("qingyin-update-settings-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("update-settings.json");
        assert!(read_automatic(&file).unwrap());
        write_automatic(&file, false).unwrap();
        assert!(!read_automatic(&file).unwrap());
        write_automatic(&file, true).unwrap();
        assert!(read_automatic(&file).unwrap());
        std::fs::write(&file, "broken").unwrap();
        assert!(read_automatic(&file).is_err());
        write_automatic(&file, false).unwrap();
        assert!(!read_automatic(&file).unwrap());
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn installer_requires_exact_release_origin() {
        let url = release_url("3.4.0", installer_suffix());
        assert!(valid_installer("3.4.0", &url));
        assert!(!valid_installer("3.5.0", &url));
        assert!(!valid_installer(
            "3.4.0",
            &url.replace("github.com", "github.com.evil.test")
        ));
        assert!(!valid_installer("../3.4.0", &url));
        assert!(!valid_installer("3.4.0", &url.replace("https:", "http:")));
    }
    #[test]
    fn updater_rejects_other_platform_installers() {
        let other = if cfg!(target_os = "macos") {
            "windows-x64.msi"
        } else {
            "macos-arm64.app.tar.gz"
        };
        let url = release_url("3.10.0", other);
        assert!(!valid_installer("3.10.0", &url));
        assert_eq!(
            update_target().starts_with("darwin-"),
            cfg!(target_os = "macos")
        );
    }
    #[test]
    fn desktop_never_forwards_platform_download_links() {
        let version = "3.10.0";
        let mut raw = json!({"version":version,"url":"https://github.com/kkkcreate/water-reminder/releases/download/v3.10.0/qingyin-3.10.0-windows-x64.msi",
            "publishedAt":"2026-12-12T00:00:00Z"});
        assert_eq!(
            release_details(&raw).unwrap().is_none(),
            cfg!(target_os = "macos")
        );
        raw["platform"] = json!(std::env::consts::OS);
        if cfg!(target_os = "macos") {
            raw["url"]=json!("https://github.com/kkkcreate/water-reminder/releases/download/macos-v3.10.0/qingyin-3.10.0-macos-arm64.dmg");
        }
        assert_eq!(
            release_details(&raw).unwrap().unwrap(),
            json!({"version":version,"publishedAt":"2026-12-12T00:00:00Z"})
        );
        raw["platform"] = json!("other");
        assert!(release_details(&raw).is_err());
        raw["platform"] = json!(std::env::consts::OS);
        raw["url"] = json!("https://evil.test/app.dmg");
        assert!(release_details(&raw).is_err());
        let wrong_prefix = if cfg!(target_os = "macos") {
            "v"
        } else {
            "macos-v"
        };
        let suffix = installer_suffix();
        assert!(!valid_installer(version,&format!("https://github.com/kkkcreate/water-reminder/releases/download/{wrong_prefix}{version}/qingyin-{version}-{suffix}")));
        assert!(!valid_installer(
            version,
            &release_url(version, "macos-arm64.dmg")
        ));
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

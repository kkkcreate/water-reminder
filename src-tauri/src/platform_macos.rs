use std::{
    path::{Path, PathBuf},
    sync::OnceLock,
};
use tauri::Manager;
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
extern "C" {
    fn qingyin_monitor(callback: extern "C" fn(i32, bool));
}

pub fn data_directory() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .map(|home| PathBuf::from(home).join("Library/Application Support/com.qingyin.water"))
        .ok_or("无法获取用户目录".into())
}
pub fn replace(from: &Path, to: &Path) -> Result<(), String> {
    std::fs::rename(from, to).map_err(|e| e.to_string())
}
fn launch_agent() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .map(|home| PathBuf::from(home).join("Library/LaunchAgents/com.qingyin.water.plist"))
        .ok_or("无法获取用户目录".into())
}
pub fn autostart(enabled: bool) -> Result<(), String> {
    let executable = enabled
        .then(std::env::current_exe)
        .transpose()
        .map_err(|e| e.to_string())?;
    configure_agent(&launch_agent()?, executable.as_deref())
}

fn configure_agent(file: &Path, executable: Option<&Path>) -> Result<(), String> {
    let Some(executable) = executable else {
        return match std::fs::remove_file(file) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        };
    };
    // 登录时启动当前安装位置的程序，不使用 KeepAlive，允许用户正常退出。
    let mut agent = plist::Dictionary::new();
    agent.insert("Label".into(), "com.qingyin.water".into());
    agent.insert(
        "ProgramArguments".into(),
        plist::Value::Array(vec![
            executable.to_string_lossy().into_owned().into(),
            "--autostart".into(),
        ]),
    );
    agent.insert("RunAtLoad".into(), true.into());
    agent.insert("LimitLoadToSessionType".into(), "Aqua".into());
    std::fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
    let temp = file.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    plist::Value::Dictionary(agent)
        .to_file_xml(&temp)
        .map_err(|e| e.to_string())
        .and_then(|_| replace(&temp, file))
        .inspect_err(|_| {
            let _ = std::fs::remove_file(&temp);
        })
}
pub fn is_autostart() -> bool {
    launch_agent().is_ok_and(|file| file.is_file())
}
pub fn raise(window: &tauri::WebviewWindow) {
    let _ = window.set_always_on_top(true);
}
extern "C" fn changed(kind: i32, blocked: bool) {
    if let Some(app) = APP.get() {
        crate::block(
            app,
            match kind {
                0 => "suspend",
                1 => "display",
                3 => "session",
                _ => "lock",
            },
            blocked,
        );
    }
}
pub fn monitor(app: tauri::AppHandle) {
    let _ = APP.set(app.clone());
    // 在应用主线程注册 Cocoa 通知；系统休眠、熄屏和锁屏时暂停提醒。
    unsafe {
        qingyin_monitor(changed);
    }
    app.state::<crate::Shared>().lock().unwrap().display = "ready".into();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn login_agent_tracks_moved_app_and_can_be_disabled_twice() {
        let dir = std::env::temp_dir().join(format!("qingyin-agent-{}", uuid::Uuid::new_v4()));
        let file = dir.join("com.qingyin.water.plist");
        for path in [
            "/Users/测试/Applications & 工具/轻饮.app",
            "/Applications/轻饮.app",
        ] {
            let exe = Path::new(path).join("Contents/MacOS/qingyin");
            configure_agent(&file, Some(&exe)).unwrap();
            let agent = plist::Value::from_file(&file).unwrap();
            let agent = agent.as_dictionary().unwrap();
            let args = agent["ProgramArguments"].as_array().unwrap();
            assert_eq!(args.len(), 2);
            assert_eq!(args[0].as_string(), exe.to_str());
            assert_eq!(args[1].as_string(), Some("--autostart"));
            assert_eq!(agent["RunAtLoad"].as_boolean(), Some(true));
            assert_eq!(agent["LimitLoadToSessionType"].as_string(), Some("Aqua"));
            assert!(!agent.contains_key("KeepAlive"));
        }
        configure_agent(&file, None).unwrap();
        configure_agent(&file, None).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}

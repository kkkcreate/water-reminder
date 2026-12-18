#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod ball_bounds;
mod ball_summary;
mod cloud;
mod config;
mod domain;
mod floating_ball;
mod local_records;
mod platform;
mod session_store;
mod updates;
use domain::*;
use std::{fs, sync::Mutex};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WebviewUrl, WebviewWindowBuilder,
};
pub struct State {
    store: Store,
    clock: Clock,
    display: String,
    session: Option<cloud::Session>,
    local_data: Option<Data>,
    restore_checked: bool,
    auth_notice: String,
    auth_retry: bool,
}
impl State {
    fn record_water(
        &mut self,
        amount: u32,
        day: String,
        expected_account: Option<Option<u64>>,
    ) -> Result<(), String> {
        // 账户校验和读写放在同一把状态锁内；登录后不能失败回退到本地记账。
        if let Some(expected) = expected_account {
            let current = self
                .session
                .as_ref()
                .and_then(|session| session.user["id"].as_u64());
            if expected != current {
                return Err("账户已切换，请重新双击记录饮水".into());
            }
        }
        if let Some(session) = &self.session {
            self.store.data = session.load()?;
        }
        let mut data = self.store.data.clone();
        data.add(amount, day)?;
        self.commit(data)
    }
    fn commit(&mut self, d: Data) -> Result<(), String> {
        d.validate()?;
        if let Some(session) = &self.session {
            match session.save(&d) {
                Ok(saved) => self.store.data = saved,
                Err(e) => {
                    if let Ok(latest) = session.load() {
                        self.store.data = latest;
                    }
                    return Err(e);
                }
            }
            Ok(())
        } else {
            let mut local = d;
            local.revision = self
                .store
                .data
                .revision
                .checked_add(1)
                .ok_or("本地数据版本无效")?;
            self.store.commit(local)
        }
    }
}
pub type Shared = Mutex<State>;
fn snapshot(s: &State) -> serde_json::Value {
    let mut v = serde_json::to_value(&s.store.data).unwrap();
    let met = s.store.data.settings.stop_at_goal
        && s.store.data.total(&today()) >= s.store.data.goal(&today()) as u64;
    let blocked = !s.clock.blockers.is_empty();
    v["runtime"] = serde_json::json!({"due":s.clock.due,"blocked":blocked,"active":s.store.data.settings.enabled&&!blocked&&!met&&s.store.data.settings.in_window(),"met":met,"displayMonitor":s.display,"packaged":true,"recovered":s.store.recovered,"smoke":std::env::args().any(|a|a=="--smoke-test")});
    v["account"] = s
        .session
        .as_ref()
        .map(|c| serde_json::json!({"server":c.base,"user":c.user,"remembered":c.remembered}))
        .unwrap_or(serde_json::Value::Null);
    v["localRecordCount"] =
        serde_json::json!(s.local_data.as_ref().unwrap_or(&s.store.data).records.len());
    v["localRecords"] = serde_json::json!(s
        .local_data
        .as_ref()
        .map(|local| local.pending_records(&s.store.data).len())
        .unwrap_or(0));
    v["runtime"]["authNotice"] = serde_json::json!(s.auth_notice);
    v["runtime"]["authRetry"] = serde_json::json!(s.auth_retry);
    v["runtime"]["platform"] = serde_json::json!(std::env::consts::OS);
    v
}
fn publish(app: &tauri::AppHandle) {
    let s = app.state::<Shared>();
    let v = snapshot(&s.lock().unwrap());
    let _ = app.emit("state-changed", v);
}
fn close(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("reminder") {
        let _ = w.destroy();
    }
}
pub fn block(app: &tauri::AppHandle, reason: &str, value: bool) {
    {
        let s = app.state::<Shared>();
        let mut s = s.lock().unwrap();
        let minutes = s.store.data.settings.interval;
        s.clock.block(reason, value, minutes);
    }
    if value {
        close(app);
    }
    publish(app);
}
fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}
fn remind(app: &tauri::AppHandle, preview: bool, placement: &str) -> Result<(), String> {
    if app.get_webview_window("reminder").is_some() {
        return Ok(());
    }
    let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
    let w = WebviewWindowBuilder::new(
        app,
        "reminder",
        WebviewUrl::App(format!("reminder.html?preview={preview}").into()),
    )
    .title("轻饮提醒")
    .inner_size(390., 370.)
    .decorations(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;
    let monitor = main
        .cursor_position()
        .ok()
        .and_then(|p| main.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| main.primary_monitor().ok().flatten());
    if let Some(m) = monitor {
        let scale = m.scale_factor();
        let size = &m.work_area().size;
        let pos = &m.work_area().position;
        let width = (390. * scale) as i32;
        let height = (370. * scale) as i32;
        let (x, y) = if placement == "corner" {
            (
                pos.x + size.width as i32 - width - 20,
                pos.y + size.height as i32 - height - 20,
            )
        } else {
            (
                pos.x + (size.width as i32 - width) / 2,
                pos.y + (size.height as i32 - height) / 2,
            )
        };
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    } else {
        let _ = w.center();
    }
    w.show().map_err(|e| e.to_string())?;
    platform::raise(&w);
    let _ = w.set_focus();
    Ok(())
}
fn get_snapshot(state: tauri::State<Shared>) -> serde_json::Value {
    snapshot(&state.lock().unwrap())
}
fn record(
    app: &tauri::AppHandle,
    amount: u32,
    day: Option<String>,
) -> Result<serde_json::Value, String> {
    record_checked(app, amount, day, None)
}
fn record_checked(
    app: &tauri::AppHandle,
    amount: u32,
    day: Option<String>,
    expected_account: Option<Option<u64>>,
) -> Result<serde_json::Value, String> {
    let day = day.unwrap_or_else(today);
    let current = day == today();
    {
        let state = app.state::<Shared>();
        let mut s = state.lock().unwrap();
        cloud::restore_once(&mut s);
        s.record_water(amount, day, expected_account)?;
        if current {
            let m = s.store.data.settings.interval;
            s.clock.reset(m);
        }
    }
    if current {
        close(app);
    }
    publish(app);
    Ok(get_snapshot(app.state()))
}
fn add_water_sync(
    app: tauri::AppHandle,
    amount: u32,
    day: Option<String>,
) -> Result<serde_json::Value, String> {
    record(&app, amount, day)
}
fn remove_water_sync(app: tauri::AppHandle, id: String) -> Result<serde_json::Value, String> {
    {
        let state = app.state::<Shared>();
        let mut s = state.lock().unwrap();
        let mut d = s.store.data.clone();
        if !d.records.iter().any(|r| r.id == id) {
            return Err("记录不存在".into());
        }
        d.records.retain(|r| r.id != id);
        s.commit(d)?;
    }
    publish(&app);
    Ok(get_snapshot(app.state()))
}
fn save_settings_sync(app: tauri::AppHandle, value: Settings) -> Result<serde_json::Value, String> {
    value.validate()?;
    {
        let state = app.state::<Shared>();
        let mut s = state.lock().unwrap();
        let old = s.store.data.settings.auto_start;
        if old != value.auto_start {
            platform::autostart(value.auto_start)?;
        }
        let mut d = s.store.data.clone();
        let reset = d.settings.interval != value.interval
            || d.settings.start != value.start
            || d.settings.end != value.end
            || d.settings.enabled != value.enabled;
        if d.settings.goal != value.goal {
            d.goals.insert(today(), value.goal);
        }
        d.settings = value.clone();
        if let Err(e) = s.commit(d) {
            if old != value.auto_start {
                let _ = platform::autostart(old);
            }
            return Err(e);
        }
        if reset {
            s.clock.reset(value.interval);
        }
    }
    close(&app);
    publish(&app);
    Ok(get_snapshot(app.state()))
}
#[tauri::command]
async fn preview_reminder(app: tauri::AppHandle, placement: String) -> Result<(), String> {
    if !["center", "corner"].contains(&placement.as_str()) {
        return Err("位置无效".into());
    }
    close(&app);
    remind(&app, true, &placement)
}
#[tauri::command]
fn close_preview(app: tauri::AppHandle) {
    close(&app);
}
#[tauri::command]
fn dismiss_reminder(app: tauri::AppHandle, snooze: bool) {
    {
        let state = app.state::<Shared>();
        let mut s = state.lock().unwrap();
        let m = if snooze {
            10
        } else {
            s.store.data.settings.interval
        };
        s.clock.reset(m);
    }
    close(&app);
    publish(&app);
}
#[tauri::command]
async fn export_data(app: tauri::AppHandle) -> Result<bool, String> {
    let Some(file) = rfd::FileDialog::new()
        .set_file_name(format!("轻饮备份-{}.json", today()))
        .add_filter("JSON", &["json"])
        .save_file()
    else {
        return Ok(false);
    };
    let state = app.state::<Shared>();
    let s = state.lock().unwrap();
    fs::write(
        file,
        serde_json::to_vec_pretty(&s.store.data).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(true)
}
fn import_data_sync(app: tauri::AppHandle) -> Result<bool, String> {
    let Some(file) = rfd::FileDialog::new()
        .add_filter("JSON", &["json"])
        .pick_file()
    else {
        return Ok(false);
    };
    let mut data: Data = serde_json::from_slice(&fs::read(file).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    data.validate()?;
    let cloud_mode = app.state::<Shared>().lock().unwrap().session.is_some();
    let result = rfd::MessageDialog::new()
        .set_title("恢复备份")
        .set_description(if cloud_mode {
            "将备份合并到当前登录账户，重复记录会跳过，本地原文件保留。是否继续？"
        } else {
            "将替换当前数据，替换前会保留独立备份。是否继续？"
        })
        .set_buttons(rfd::MessageButtons::YesNo)
        .show();
    if result != rfd::MessageDialogResult::Yes {
        return Ok(false);
    }
    {
        let state = app.state::<Shared>();
        let mut s = state.lock().unwrap();
        data.settings.auto_start = s.store.data.settings.auto_start;
        if let Some(session) = &s.session {
            let reply = session.request(
                "POST",
                "/api/migrations/local",
                Some(&serde_json::to_value(&data).map_err(|e| e.to_string())?),
            )?;
            let mut merged: Data =
                serde_json::from_value(reply["data"].clone()).map_err(|e| e.to_string())?;
            merged.settings.auto_start = platform::is_autostart();
            s.store.data = merged;
        } else {
            fs::copy(
                &s.store.file,
                s.store
                    .file
                    .with_extension(format!("json.before-import-{}", now())),
            )
            .map_err(|e| e.to_string())?;
            let m = data.settings.interval;
            s.commit(data)?;
            s.clock.reset(m);
        }
    }
    close(&app);
    publish(&app);
    Ok(true)
}
#[tauri::command]
fn smoke_result(app: tauri::AppHandle, ok: bool, message: String) {
    if !std::env::args().any(|a| a == "--smoke-test") {
        return;
    }
    let bounds_error = app
        .get_webview_window("floating-ball")
        .ok_or_else(|| "悬浮球窗口未创建".to_string())
        .and_then(|window| ball_bounds::smoke_check(&window))
        .err();
    // 等待气泡网页的显示回执时，主线程需要继续处理窗口移动和网页命令。
    std::thread::spawn(move || {
        let error = bounds_error.or_else(|| ball_summary::smoke_check(&app).err());
        finish_smoke(app, ok && error.is_none(), error.unwrap_or(message));
    });
}

fn finish_smoke(app: tauri::AppHandle, ok: bool, message: String) {
    let expected_visible = std::env::args().any(|arg| arg == "--expect-update-visible");
    let visible = app
        .get_webview_window("main")
        .is_some_and(|window| window.is_visible().unwrap_or(false));
    let ok = ok && (!expected_visible || visible);
    let message = if expected_visible && !visible {
        "更新后主窗口未打开".to_string()
    } else {
        message
    };
    let _ = fs::write(
        std::env::temp_dir().join("qingyin-rust-smoke/ui-result.json"),
        serde_json::json!({"ok":ok,"message":message,"version":app.package_info().version.to_string(),"arch":std::env::consts::ARCH}).to_string(),
    );
    app.exit(if ok { 0 } else { 1 });
}
#[tauri::command]
async fn add_water(
    app: tauri::AppHandle,
    amount: u32,
    day: Option<String>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || add_water_sync(app, amount, day))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn add_floating_ball_water(
    app: tauri::AppHandle,
    expected_account: Option<u64>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let amount = floating_ball::floating_ball_amount(app.state());
        record_checked(&app, amount, None, Some(expected_account))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn remove_water(app: tauri::AppHandle, id: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || remove_water_sync(app, id))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn save_settings(
    app: tauri::AppHandle,
    value: Settings,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || save_settings_sync(app, value))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn import_data(app: tauri::AppHandle) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || import_data_sync(app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_state(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let shared = app.state::<Shared>();
        let mut s = shared.lock().unwrap();
        cloud::restore_once(&mut s);
        snapshot(&s)
    })
    .await
    .map_err(|e| e.to_string())
}
fn main() {
    let smoke = std::env::args().any(|a| a == "--smoke-test");
    let dir = if smoke {
        std::env::temp_dir().join("qingyin-rust-smoke")
    } else {
        platform::data_directory().expect("无法确定应用数据目录")
    };
    let store = match Store::load(dir) {
        Ok(s) => s,
        Err(e) => {
            rfd::MessageDialog::new()
                .set_title("轻饮无法启动")
                .set_description(e)
                .show();
            return;
        }
    };
    let clock = Clock::new(&store.data.settings);
    let builder = tauri::Builder::default();
    let builder = if smoke {
        builder
    } else {
        builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_main(app)
        }))
    };
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
        .manage(cloud::GithubPending::default())
        .manage(cloud::RankingSession::default())
        .manage(Mutex::new(State {
            store,
            clock,
            display: "starting".into(),
            session: None,
            local_data: None,
            restore_checked: false,
            auth_notice: String::new(),
            auth_retry: false,
        }))
        .invoke_handler(tauri::generate_handler![
            floating_ball::floating_ball_status,
            floating_ball::set_floating_ball,
            floating_ball::resize_floating_character,
            ball_summary::set_ball_summary,
            ball_summary::ball_summary_snapshot,
            ball_summary::present_ball_summary,
            ball_summary::dismiss_ball_summary,
            #[cfg(target_os = "windows")]
            ball_bounds::floating_ball_dragging,
            floating_ball::floating_ball_amount,
            floating_ball::set_floating_ball_amount,
            floating_ball::floating_ball_companion,
            floating_ball::set_floating_ball_companion,
            #[cfg(target_os = "macos")]
            ball_bounds::move_floating_ball,
            add_floating_ball_water,
            get_state,
            add_water,
            remove_water,
            local_records::local_records,
            save_settings,
            preview_reminder,
            dismiss_reminder,
            close_preview,
            export_data,
            import_data,
            smoke_result,
            cloud::cloud_action,
            updates::update_status,
            updates::acknowledge_update,
            updates::set_automatic_updates,
            updates::check_update,
            updates::watch_release,
            updates::download_update,
            updates::install_update
        ])
        .setup(move |app| {
            let quit = MenuItem::with_id(app, "quit", "退出轻饮", true, None::<&str>)?;
            #[cfg(target_os = "macos")]
            let menu = {
                let show = MenuItem::with_id(app, "show", "打开轻饮", true, None::<&str>)?;
                Menu::with_items(app, &[&show, &quit])?
            };
            #[cfg(target_os = "windows")]
            let menu = Menu::with_items(app, &[&quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("轻饮 · 记得喝水")
                .menu(&menu)
                .show_menu_on_left_click(cfg!(target_os = "macos"))
                .on_menu_event(|app, e| {
                    if e.id.as_ref() == "show" {
                        show_main(app);
                    }
                    if e.id.as_ref() == "quit" {
                        app.exit(0);
                    }
                })
                .on_tray_icon_event(|tray, e| {
                    if cfg!(target_os = "windows")
                        && matches!(
                            e,
                            TrayIconEvent::Click {
                                button: MouseButton::Left,
                                button_state: MouseButtonState::Up,
                                ..
                            }
                        )
                    {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;
            let handle = app.handle().clone();
            {
                let state = app.state::<Shared>();
                let mut s = state.lock().unwrap();
                s.store.data.settings.auto_start = !smoke && platform::is_autostart();
                if s.store.data.settings.auto_start {
                    platform::autostart(true)?;
                }
            }
            let ball_file = app
                .state::<Shared>()
                .lock()
                .unwrap()
                .store
                .file
                .with_file_name("floating-ball.txt");
            floating_ball::setup(&handle, ball_file)?;
            platform::monitor(handle.clone());
            let updated = updates::should_open_after_update(
                &app.state::<Shared>().lock().unwrap().store.file,
                &app.package_info().version.to_string(),
            );
            if updated || !std::env::args().any(|a| a == "--autostart") {
                show_main(&handle);
            }
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(1));
                let fire = {
                    let state = handle.state::<Shared>();
                    let mut s = state.lock().unwrap();
                    let settings = s.store.data.settings.clone();
                    let met = s.store.data.total(&today()) >= s.store.data.goal(&today()) as u64;
                    if s.clock.tick(now(), &settings, met) {
                        Some(settings.placement)
                    } else {
                        None
                    }
                };
                if let Some(p) = fire {
                    if let Err(error) = remind(&handle, false, &p) {
                        let state = handle.state::<Shared>();
                        let mut s = state.lock().unwrap();
                        s.clock.reset(1);
                        let _ = fs::write(s.store.file.with_extension("reminder-error.log"), error);
                    }
                }
                if let Some(w) = handle.get_webview_window("reminder") {
                    platform::raise(&w);
                }
                if let Some(w) = handle.get_webview_window("floating-ball") {
                    ball_bounds::keep_visible(&w);
                }
                publish(&handle);
            });
            if smoke {
                let h = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(30));
                    let _ = fs::write(
                        std::env::temp_dir().join("qingyin-rust-smoke/ui-result.json"),
                        r#"{"ok":false,"message":"界面测试超时"}"#,
                    );
                    h.exit(1);
                });
            }
            Ok(())
        })
        .on_window_event(|win, e| {
            if win.label() == "floating-ball"
                && matches!(
                    e,
                    tauri::WindowEvent::Moved(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
                )
            {
                let _ = ball_summary::follow(win.app_handle(), None);
            }
            if matches!(win.label(), "floating-ball" | "ball-summary") {
                if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                    // 保留悬浮窗口，通过偏好设置控制显示，避免关闭后无法再次开启。
                    api.prevent_close();
                }
            }
            if win.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let exit = win
                        .state::<Shared>()
                        .lock()
                        .unwrap()
                        .store
                        .data
                        .settings
                        .close_action
                        == "exit";
                    if exit {
                        win.app_handle().exit(0);
                    } else {
                        let _ = win.hide();
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("轻饮运行失败")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if matches!(_event, tauri::RunEvent::Reopen { .. }) {
                show_main(_app);
            }
        });
}

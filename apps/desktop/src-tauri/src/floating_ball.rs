use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

// 只包住水球、阴影和两种角色的完整端杯动作。
pub const WIDTH: u32 = 182;
pub const HEIGHT: u32 = 248;
pub const KURAPIKA_HEIGHT: u32 = 268;

pub struct FloatingBall {
    summary_offset: Mutex<f64>,
    file: PathBuf,
    enabled: Mutex<bool>,
    amount_file: PathBuf,
    amount: Mutex<u32>,
    companion_file: PathBuf,
    companion: Mutex<Companion>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Character {
    Miaomiao,
    Kurapika,
    Random,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
pub struct Companion {
    character: Character,
    voice: bool,
}

fn read_companion(file: &std::path::Path) -> Companion {
    fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Companion {
            character: Character::Miaomiao,
            voice: false,
        })
}

fn save_companion(
    file: &std::path::Path,
    current: &mut Companion,
    next: Companion,
) -> Result<(), String> {
    let bytes = serde_json::to_vec(&next).map_err(|e| e.to_string())?;
    fs::write(file, bytes).map_err(|e| format!("悬浮球角色设置保存失败：{e}"))?;
    *current = next;
    Ok(())
}

fn read_enabled(file: &std::path::Path) -> bool {
    // 未设置时默认显示，保留用户明确保存的关闭选择。
    fs::read_to_string(file)
        .map(|value| value.trim() != "false")
        .unwrap_or(true)
}

fn read_amount(file: &std::path::Path) -> u32 {
    fs::read_to_string(file)
        .ok()
        .and_then(|value| value.trim().parse::<u32>().ok())
        .filter(|amount| (1..=5000).contains(amount))
        .unwrap_or(200)
}

fn save_amount(file: &std::path::Path, current: &mut u32, amount: u32) -> Result<(), String> {
    if !(1..=5000).contains(&amount) {
        return Err("双击加水量应为 1–5000 ml".into());
    }
    fs::write(file, amount.to_string()).map_err(|e| format!("双击加水量保存失败：{e}"))?;
    *current = amount;
    Ok(())
}

pub fn setup(app: &tauri::AppHandle, file: PathBuf) -> Result<(), String> {
    let enabled = read_enabled(&file);
    let amount_file = file.with_file_name("floating-ball-amount.txt");
    let amount = read_amount(&amount_file);
    let companion_file = file.with_file_name("floating-ball-companion.json");
    let companion = read_companion(&companion_file);
    app.manage(FloatingBall {
        summary_offset: Mutex::new(0.0),
        file,
        enabled: Mutex::new(enabled),
        amount_file,
        amount: Mutex::new(amount),
        companion_file,
        companion: Mutex::new(companion),
    });
    let window = WebviewWindowBuilder::new(
        app,
        "floating-ball",
        WebviewUrl::App("floating-ball.html".into()),
    )
    .title("轻饮 · 今日进度")
    // 悬浮球常在其他应用前方，第一次按下就应交给网页处理拖动。
    .accept_first_mouse(true)
    .inner_size(WIDTH as f64, HEIGHT as f64)
    .initialization_script(if cfg!(target_os = "macos") {
        "window.qingyinMacDrag = true;"
    } else {
        ""
    })
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;
    crate::ball_bounds::install(&window)?;
    if let Some(monitor) = window.primary_monitor().map_err(|e| e.to_string())? {
        let area = monitor.work_area();
        let inset = |size| ((size + 20) as f64 * monitor.scale_factor()).round() as i32;
        window
            .set_position(tauri::PhysicalPosition::new(
                area.position.x + (area.size.width as i32 - inset(WIDTH)).max(0),
                area.position.y + (area.size.height as i32 - inset(HEIGHT)).max(0),
            ))
            .map_err(|e| e.to_string())?;
    }
    if enabled {
        window.show().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn layout_floating_ball(
    window: tauri::WebviewWindow,
    state: tauri::State<FloatingBall>,
    open: bool,
    character: Character,
) -> Result<crate::ball_bounds::Layout, String> {
    if window.label() != "floating-ball" {
        return Err("无效的悬浮球布局请求".into());
    }
    let mut offset = state.summary_offset.lock().unwrap();
    let height = if character == Character::Kurapika {
        KURAPIKA_HEIGHT
    } else {
        HEIGHT
    };
    let layout = crate::ball_bounds::resize(&window, *offset, open, height)?;
    *offset = layout.offset;
    Ok(layout)
}

#[tauri::command]
pub fn floating_ball_companion(state: tauri::State<FloatingBall>) -> Companion {
    *state.companion.lock().unwrap()
}

#[tauri::command]
pub fn set_floating_ball_companion(
    app: tauri::AppHandle,
    state: tauri::State<FloatingBall>,
    value: Companion,
) -> Result<(), String> {
    let mut current = state.companion.lock().unwrap();
    save_companion(&state.companion_file, &mut current, value)?;
    let _ = app.emit("floating-ball-companion", value);
    Ok(())
}

#[tauri::command]
pub fn floating_ball_status(state: tauri::State<FloatingBall>) -> bool {
    *state.enabled.lock().unwrap()
}

#[tauri::command]
pub fn floating_ball_amount(state: tauri::State<FloatingBall>) -> u32 {
    *state.amount.lock().unwrap()
}

#[tauri::command]
pub fn set_floating_ball_amount(
    state: tauri::State<FloatingBall>,
    amount: u32,
) -> Result<(), String> {
    save_amount(
        &state.amount_file,
        &mut state.amount.lock().unwrap(),
        amount,
    )
}

#[tauri::command]
pub fn set_floating_ball(
    app: tauri::AppHandle,
    state: tauri::State<FloatingBall>,
    enabled: bool,
) -> Result<(), String> {
    let mut current = state.enabled.lock().unwrap();
    let window = app
        .get_webview_window("floating-ball")
        .ok_or("悬浮球窗口不可用")?;
    fs::write(&state.file, if enabled { "true" } else { "false" })
        .map_err(|e| format!("悬浮球设置保存失败：{e}"))?;
    let result = if enabled {
        crate::ball_bounds::keep_visible(&window);
        window.show()
    } else {
        window.hide()
    };
    if let Err(error) = result {
        let _ = fs::write(&state.file, if *current { "true" } else { "false" });
        return Err(error.to_string());
    }
    *current = enabled;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn companion_is_local_and_preserves_voice_choice() {
        let dir = std::env::temp_dir().join(format!("qingyin-companion-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("companion.json");
        let initial = read_companion(&path);
        assert_eq!(initial.character, Character::Miaomiao);
        assert!(!initial.voice);
        fs::write(&path, r#"{"character":"kurapika","voice":true}"#).unwrap();
        assert!(read_companion(&path).voice);
        let mut current = initial;
        let custom = Companion {
            character: Character::Random,
            voice: true,
        };
        save_companion(&path, &mut current, custom).unwrap();
        assert_eq!(read_companion(&path), custom);
        assert!(save_companion(&dir, &mut current, initial).is_err());
        assert_eq!(current, custom);
        fs::write(&path, r#"{"character":"other","voice":true}"#).unwrap();
        assert_eq!(read_companion(&path), initial);
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn visibility_defaults_on_and_preserves_explicit_choice() {
        let file =
            std::env::temp_dir().join(format!("qingyin-ball-visible-{}", uuid::Uuid::new_v4()));
        assert!(read_enabled(&file));
        fs::write(&file, "false").unwrap();
        assert!(!read_enabled(&file));
        fs::write(&file, "true").unwrap();
        assert!(read_enabled(&file));
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn quick_amount_persists_and_rejects_invalid_or_failed_writes() {
        let directory = std::env::temp_dir().join(format!("qingyin-ball-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&directory).unwrap();
        let file = directory.join("amount.txt");
        let mut current = read_amount(&file);
        assert_eq!(current, 200);
        for amount in [1, 350, 5000] {
            save_amount(&file, &mut current, amount).unwrap();
            assert_eq!(read_amount(&file), amount);
        }
        for amount in [0, 5001] {
            assert!(save_amount(&file, &mut current, amount).is_err());
            assert_eq!(current, 5000);
            assert_eq!(read_amount(&file), 5000);
        }
        assert!(save_amount(&directory, &mut current, 300).is_err());
        assert_eq!(current, 5000);
        fs::write(&file, "broken").unwrap();
        assert_eq!(read_amount(&file), 200);
        fs::remove_file(file).unwrap();
        fs::remove_dir(directory).unwrap();
    }
}

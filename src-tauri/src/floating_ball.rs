use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

pub struct FloatingBall {
    file: PathBuf,
    enabled: Mutex<bool>,
}

pub fn setup(app: &tauri::AppHandle, file: PathBuf) -> Result<(), String> {
    let enabled = fs::read_to_string(&file).ok().as_deref() == Some("true");
    let window = WebviewWindowBuilder::new(
        app,
        "floating-ball",
        WebviewUrl::App("floating-ball.html".into()),
    )
    .title("轻饮 · 今日进度")
    .inner_size(144., 144.)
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
        let size = (164. * monitor.scale_factor()) as i32;
        window
            .set_position(tauri::PhysicalPosition::new(
                area.position.x + (area.size.width as i32 - size).max(0),
                area.position.y + (area.size.height as i32 - size).max(0),
            ))
            .map_err(|e| e.to_string())?;
    }
    app.manage(FloatingBall {
        file,
        enabled: Mutex::new(enabled),
    });
    if enabled {
        window.show().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn floating_ball_status(state: tauri::State<FloatingBall>) -> bool {
    *state.enabled.lock().unwrap()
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

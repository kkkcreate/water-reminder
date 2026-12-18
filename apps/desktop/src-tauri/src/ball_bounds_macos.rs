use tauri::{PhysicalPosition, WebviewWindow};

pub(super) fn set_frame(
    window: &WebviewWindow,
    frame: &tauri::PhysicalRect<i32, u32>,
) -> Result<(), String> {
    window.set_size(frame.size).map_err(|e| e.to_string())?;
    window
        .set_position(frame.position)
        .map_err(|e| e.to_string())
}

extern "C" {
    fn qingyin_drag_ball(window: *mut std::ffi::c_void, x: f64, y: f64);
    fn qingyin_ball_accepts_first_mouse(window: *mut std::ffi::c_void) -> bool;
}

#[tauri::command]
pub fn move_floating_ball(window: WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    if window.label() != "floating-ball" || !x.is_finite() || !y.is_finite() {
        return Err("无效的悬浮球拖动请求".into());
    }
    let ball = window.clone();
    window
        .run_on_main_thread(move || {
            if let Ok(handle) = ball.ns_window() {
                // 在主线程内同步使用当前窗口持有的原生指针。
                unsafe { qingyin_drag_ball(handle, x, y) };
            }
        })
        .map_err(|e| e.to_string())
}

fn constrain(
    position: PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
    area: &tauri::PhysicalRect<i32, u32>,
) -> PhysicalPosition<i32> {
    PhysicalPosition::new(
        position.x.clamp(
            area.position.x,
            area.position.x + area.size.width.saturating_sub(size.width) as i32,
        ),
        position.y.clamp(
            area.position.y,
            area.position.y + area.size.height.saturating_sub(size.height) as i32,
        ),
    )
}
pub fn install(_: &WebviewWindow) -> Result<(), String> {
    Ok(())
}
pub fn keep_visible(window: &WebviewWindow) {
    let (Ok(position), Ok(size)) = (window.outer_position(), window.outer_size()) else {
        return;
    };
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let fixed = constrain(position, size, monitor.work_area());
        if fixed != position {
            let _ = window.set_position(fixed);
        }
    }
}
pub fn smoke_check(window: &WebviewWindow) -> Result<(), String> {
    let handle = window.ns_window().map_err(|e| e.to_string())?;
    if !unsafe { qingyin_ball_accepts_first_mouse(handle) } {
        return Err("悬浮球未接收非活跃窗口的首次按下".into());
    }
    let original = window.outer_position().map_err(|e| e.to_string())?;
    window
        .set_position(PhysicalPosition::new(-100_000, -100_000))
        .map_err(|e| e.to_string())?;
    keep_visible(window);
    let position = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let visible = window
        .available_monitors()
        .map_err(|e| e.to_string())?
        .iter()
        .any(|monitor| constrain(position, size, monitor.work_area()) == position);
    window.set_position(original).map_err(|e| e.to_string())?;
    if visible {
        Ok(())
    } else {
        Err("悬浮球未被找回到屏幕工作区".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::floating_ball::{HEIGHT, WIDTH};
    #[test]
    fn bounds_handle_negative_coordinates_and_oversized_windows() {
        let area = tauri::PhysicalRect {
            position: PhysicalPosition::new(-1920, 40),
            size: tauri::PhysicalSize::new(1920, 1040),
        };
        assert_eq!(
            constrain(
                PhysicalPosition::new(-5000, -100),
                tauri::PhysicalSize::new(WIDTH, HEIGHT),
                &area
            ),
            PhysicalPosition::new(-1920, 40)
        );
        assert_eq!(
            constrain(
                PhysicalPosition::new(0, 1080),
                tauri::PhysicalSize::new(WIDTH * 2, HEIGHT * 2),
                &area
            ),
            PhysicalPosition::new(-364, 584)
        );
        assert_eq!(
            constrain(
                PhysicalPosition::new(0, 0),
                tauri::PhysicalSize::new(3000, 2000),
                &area
            ),
            area.position
        );
    }
}

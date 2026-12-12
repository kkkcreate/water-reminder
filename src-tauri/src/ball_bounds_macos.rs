use tauri::{PhysicalPosition, WebviewWindow};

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
    #[test]
    fn bounds_handle_negative_coordinates_and_oversized_windows() {
        let area = tauri::PhysicalRect {
            position: PhysicalPosition::new(-1920, 40),
            size: tauri::PhysicalSize::new(1920, 1040),
        };
        assert_eq!(
            constrain(
                PhysicalPosition::new(-5000, -100),
                tauri::PhysicalSize::new(144, 144),
                &area
            ),
            PhysicalPosition::new(-1920, 40)
        );
        assert_eq!(
            constrain(
                PhysicalPosition::new(0, 1080),
                tauri::PhysicalSize::new(144, 144),
                &area
            ),
            PhysicalPosition::new(-144, 936)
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

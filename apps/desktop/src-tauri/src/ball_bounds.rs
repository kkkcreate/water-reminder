#[cfg(target_os = "windows")]
#[path = "ball_bounds_windows.rs"]
mod implementation;
#[cfg(target_os = "macos")]
#[path = "ball_bounds_macos.rs"]
mod implementation;
pub use implementation::*;

use crate::floating_ball::WIDTH;
use tauri::{PhysicalPosition, PhysicalRect, WebviewWindow};

pub fn resize_character(window: &WebviewWindow, height: u32) -> Result<(), String> {
    let Some(monitor) = window.current_monitor().map_err(|e| e.to_string())? else {
        return Ok(());
    };
    let size = tauri::LogicalSize::new(WIDTH, height).to_physical::<u32>(monitor.scale_factor());
    let current = window.outer_size().map_err(|e| e.to_string())?;
    if current != size {
        let mut position = window.outer_position().map_err(|e| e.to_string())?;
        position.y = (position.y + current.height as i32 - size.height as i32)
            .max(monitor.work_area().position.y);
        set_frame(window, &PhysicalRect { position, size })?;
    }
    Ok(())
}

pub const SUMMARY_WIDTH: u32 = 226;
pub const SUMMARY_HEIGHT: u32 = 148;

// 气泡独立移动，角色窗口始终保持紧凑。贴边时只平移气泡，不改变抓取点。
pub fn summary_position(
    ball: PhysicalPosition<i32>,
    area: &PhysicalRect<i32, u32>,
    scale: f64,
) -> (&'static str, PhysicalPosition<i32>) {
    let px = |value: i32| (value as f64 * scale).round() as i32;
    let top = area.position.y;
    let left = area.position.x;
    let right = left + area.size.width as i32 - px(SUMMARY_WIDTH as i32);
    let (side, x, y) = if ball.y - top >= px(SUMMARY_HEIGHT as i32) {
        ("top", ball.x - px(22), ball.y - px(SUMMARY_HEIGHT as i32))
    } else if ball.x - left >= px(179) {
        ("left", ball.x - px(179), ball.y)
    } else {
        ("right", ball.x + px(163), ball.y)
    };
    (
        side,
        PhysicalPosition::new(x.clamp(left, right.max(left)), y),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn summary_follows_ball_across_edges_without_changing_ball_bounds() {
        let area = PhysicalRect {
            position: PhysicalPosition::new(-1920, 40),
            size: tauri::PhysicalSize::new(1920, 1040),
        };
        for scale in [1., 1.25, 1.5, 2.] {
            let px = |v: f64| (v * scale).round() as i32;
            let top = 40 + px(148.);
            let left = -1920 + px(179.);
            for (x, y, side) in [
                (-1920, top, "top"),
                (left, top, "top"),
                (-px(182.), top, "top"),
                (left, top - 1, "left"),
                (left - 1, 40, "right"),
                (-1920, 40, "right"),
            ] {
                let (actual, pos) = summary_position(PhysicalPosition::new(x, y), &area, scale);
                assert_eq!(actual, side);
                assert!(pos.x >= -1920 && pos.y >= 40 && pos.x + px(226.) <= 0);
                if side == "top" {
                    assert_eq!(pos.y + px(148.), y);
                } else {
                    assert_eq!(pos.y, y);
                }
            }
        }
    }
}

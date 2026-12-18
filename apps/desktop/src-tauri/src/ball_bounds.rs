#[cfg(target_os = "windows")]
#[path = "ball_bounds_windows.rs"]
mod implementation;
#[cfg(target_os = "macos")]
#[path = "ball_bounds_macos.rs"]
mod implementation;
pub use implementation::*;

use crate::floating_ball::WIDTH;
use tauri::{PhysicalPosition, PhysicalRect, PhysicalSize, WebviewWindow};

#[derive(serde::Serialize)]
pub struct Layout {
    side: &'static str,
    // 网页以逻辑像素定位角色，原生窗口以物理像素贴合工作区。
    pub offset: f64,
    #[serde(skip)]
    frame: PhysicalRect<i32, u32>,
}

fn layout(
    current: PhysicalRect<i32, u32>,
    area: &PhysicalRect<i32, u32>,
    scale: f64,
    offset: f64,
    open: bool,
    compact_height: u32,
) -> Layout {
    let px = |value: f64| (value * scale).round() as i32;
    let width = px(WIDTH as f64);
    let height = px(compact_height as f64);
    // 以收起时的左下角为锚点，避免反复展开时累积取整误差。
    let x = current.position.x + px(offset);
    let bottom = (current.position.y + current.size.height as i32).max(area.position.y + height);
    let right = area.position.x + area.size.width as i32;
    let (side, w, h, left) = if !open {
        ("closed", width, height, x)
    } else if bottom - area.position.y >= px(396.) {
        let w = px(226.);
        let left = (x - (w - width) / 2).clamp(area.position.x, (right - w).max(area.position.x));
        ("top", w, px(396.), left)
    } else if x - area.position.x >= px(176.) {
        // 角色坐在水球右侧，左边的气泡可利用球面上方的空白。
        ("left", width + px(176.), height, x - px(176.))
    } else {
        ("right", width + px(204.), height, x)
    };
    Layout {
        side,
        offset: (x - left) as f64 / scale,
        frame: PhysicalRect {
            position: PhysicalPosition::new(left, bottom - h),
            size: PhysicalSize::new(w as u32, h as u32),
        },
    }
}

pub fn resize(
    window: &WebviewWindow,
    offset: f64,
    open: bool,
    compact_height: u32,
) -> Result<Layout, String> {
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("无法获取悬浮球所在屏幕")?;
    let current = PhysicalRect {
        position: window.outer_position().map_err(|e| e.to_string())?,
        size: window.outer_size().map_err(|e| e.to_string())?,
    };
    let next = layout(
        current,
        monitor.work_area(),
        monitor.scale_factor(),
        offset,
        open,
        compact_height,
    );
    set_frame(window, &next.frame)?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summary_prefers_top_then_left_then_right_and_restores_anchor() {
        let area = PhysicalRect {
            position: PhysicalPosition::new(-1920, 40),
            size: PhysicalSize::new(1920, 1040),
        };
        for height in [248, 268] {
            for scale in [1., 1.25, 1.5, 2.] {
                let px = |v: f64| (v * scale).round() as i32;
                let size = PhysicalSize::new(px(182.) as u32, px(height as f64) as u32);
                let top = 40 + px(396.) - size.height as i32;
                let left = -1920 + px(176.);
                for (x, y, side) in [
                    (-1920, top, "top"),
                    (left, top, "top"),
                    (-(size.width as i32), top, "top"),
                    (left, top - 1, "left"),
                    (left - 1, 40, "right"),
                    (-1920, 40, "right"),
                ] {
                    let position = PhysicalPosition::new(x, y);
                    let expanded = layout(
                        PhysicalRect { position, size },
                        &area,
                        scale,
                        0.,
                        true,
                        height,
                    );
                    assert_eq!(expanded.side, side);
                    let frame = expanded.frame;
                    assert!(frame.position.x >= -1920 && frame.position.y >= 40);
                    assert!(frame.position.x + frame.size.width as i32 <= 0);
                    let closed = layout(frame, &area, scale, expanded.offset, false, height);
                    assert_eq!(closed.frame.position, position);
                    assert_eq!(closed.frame.size, size);
                }
            }
        }
    }
}

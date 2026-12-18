use std::sync::atomic::{AtomicBool, Ordering};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::Gdi::*,
    UI::{Shell::*, WindowsAndMessaging::*},
};

static DRAGGING: AtomicBool = AtomicBool::new(false);
const SUBCLASS_ID: usize = 0x5142;

pub(super) fn set_frame(
    window: &tauri::WebviewWindow,
    frame: &tauri::PhysicalRect<i32, u32>,
) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;
    // 一次调整尺寸和位置，避免先改变尺寸时被工作区边界推走。
    let ok = unsafe {
        SetWindowPos(
            hwnd,
            std::ptr::null_mut(),
            frame.position.x,
            frame.position.y,
            frame.size.width as i32,
            frame.size.height as i32,
            SWP_NOZORDER | SWP_NOACTIVATE,
        )
    };
    if ok == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}

fn constrain(rect: RECT, area: RECT) -> RECT {
    let width = rect.right - rect.left;
    let height = rect.bottom - rect.top;
    let left = rect
        .left
        .clamp(area.left, (area.right - width).max(area.left));
    let top = rect
        .top
        .clamp(area.top, (area.bottom - height).max(area.top));
    RECT {
        left,
        top,
        right: left + width,
        bottom: top + height,
    }
}
unsafe fn work_area(monitor: HMONITOR) -> Option<RECT> {
    let mut info: MONITORINFO = std::mem::zeroed();
    info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
    (GetMonitorInfoW(monitor, &mut info) != 0).then_some(info.rcWork)
}
unsafe fn recover(hwnd: HWND) {
    let mut rect: RECT = std::mem::zeroed();
    if GetWindowRect(hwnd, &mut rect) == 0 {
        return;
    }
    if let Some(area) = work_area(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)) {
        let fixed = constrain(rect, area);
        if fixed.left != rect.left || fixed.top != rect.top {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                fixed.left,
                fixed.top,
                0,
                0,
                SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            );
        }
    }
}
unsafe extern "system" fn window_proc(
    hwnd: HWND,
    message: u32,
    w: WPARAM,
    l: LPARAM,
    _: usize,
    _: usize,
) -> LRESULT {
    match message {
        WM_ENTERSIZEMOVE => DRAGGING.store(true, Ordering::Relaxed),
        WM_MOVING if l != 0 => {
            // 使用物理像素和鼠标所在屏幕，跨屏时不被旧屏幕边界锁住；工作区排除任务栏。
            let rect = &mut *(l as *mut RECT);
            let mut cursor: POINT = std::mem::zeroed();
            if GetCursorPos(&mut cursor) != 0 {
                if let Some(area) = work_area(MonitorFromPoint(cursor, MONITOR_DEFAULTTONEAREST)) {
                    *rect = constrain(*rect, area);
                    return 1;
                }
            }
        }
        WM_EXITSIZEMOVE => {
            DRAGGING.store(false, Ordering::Relaxed);
            recover(hwnd);
        }
        WM_NCDESTROY => {
            RemoveWindowSubclass(hwnd, Some(window_proc), SUBCLASS_ID);
        }
        _ => (),
    }
    DefSubclassProc(hwnd, message, w, l)
}
pub fn install(window: &tauri::WebviewWindow) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;
    if unsafe { SetWindowSubclass(hwnd, Some(window_proc), SUBCLASS_ID, 0) } == 0 {
        return Err("无法初始化悬浮球屏幕边界".into());
    }
    Ok(())
}
pub fn keep_visible(window: &tauri::WebviewWindow) {
    // 拔除显示器、调整缩放或任务栏后自动找回窗口；拖动期间交给 WM_MOVING 限制。
    if !DRAGGING.load(Ordering::Relaxed) {
        if let Ok(hwnd) = window.hwnd() {
            unsafe {
                recover(hwnd.0 as HWND);
            }
        }
    }
}

pub fn smoke_check(window: &tauri::WebviewWindow) -> Result<(), String> {
    let original = window.outer_position().map_err(|e| e.to_string())?;
    window
        .set_position(tauri::PhysicalPosition::new(-100_000, -100_000))
        .map_err(|e| e.to_string())?;
    keep_visible(window);
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;
    let valid = unsafe {
        let mut rect: RECT = std::mem::zeroed();
        GetWindowRect(hwnd, &mut rect) != 0
            && work_area(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)).is_some_and(|area| {
                rect.left >= area.left
                    && rect.top >= area.top
                    && rect.right <= area.right
                    && rect.bottom <= area.bottom
            })
    };
    window.set_position(original).map_err(|e| e.to_string())?;
    if !valid {
        return Err("悬浮球未被找回到屏幕工作区".into());
    }
    // 在打包后的实际窗口上检查非可调整大小窗口也能展开并准确还原。
    let compact = window.outer_size().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let height = (compact.height as f64 / scale).round() as u32;
    let expanded = super::resize(window, 0., true, height)?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    super::resize(window, expanded.offset, false, height)?;
    if size != expanded.frame.size
        || size == compact
        || window.outer_position().map_err(|e| e.to_string())? != original
        || window.outer_size().map_err(|e| e.to_string())? != compact
    {
        return Err("悬浮球展开或收起后窗口边界异常".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounds_support_negative_coordinates_taskbars_and_scaled_windows() {
        for (area, dpi) in [
            (
                RECT {
                    left: 0,
                    top: 0,
                    right: 1920,
                    bottom: 1040,
                },
                96,
            ),
            (
                RECT {
                    left: -2560,
                    top: -300,
                    right: 0,
                    bottom: 1100,
                },
                144,
            ),
            (
                RECT {
                    left: 1920,
                    top: 40,
                    right: 3840,
                    bottom: 1080,
                },
                192,
            ),
        ] {
            let width = crate::floating_ball::WIDTH as i32 * dpi / 96;
            let height = crate::floating_ball::HEIGHT as i32 * dpi / 96;
            for (x, y) in [
                (area.left - 300, area.top - 300),
                (area.right, area.bottom),
                (area.left + 50, area.top + 50),
            ] {
                let fixed = constrain(
                    RECT {
                        left: x,
                        top: y,
                        right: x + width,
                        bottom: y + height,
                    },
                    area,
                );
                assert!(
                    fixed.left >= area.left
                        && fixed.top >= area.top
                        && fixed.right <= area.right
                        && fixed.bottom <= area.bottom
                );
                assert_eq!(fixed.right - fixed.left, width);
                assert_eq!(fixed.bottom - fixed.top, height);
            }
        }
    }
}

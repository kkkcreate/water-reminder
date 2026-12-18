use crate::ball_bounds::{summary_position, SUMMARY_HEIGHT, SUMMARY_WIDTH};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Content {
    character: crate::floating_ball::Character,
    current: bool,
    last: Option<u32>,
    amount: u64,
    goal: u64,
    text: String,
}

#[derive(Clone, Default, serde::Serialize)]
pub struct Summary {
    revision: u32,
    content: Option<Content>,
    side: &'static str,
}

type State = Mutex<Summary>;

pub fn setup(app: &AppHandle) -> Result<(), String> {
    app.manage(State::default());
    WebviewWindowBuilder::new(
        app,
        "ball-summary",
        WebviewUrl::App("ball-summary.html".into()),
    )
    .title("轻饮 · 今日饮水详情")
    .inner_size(SUMMARY_WIDTH as f64, SUMMARY_HEIGHT as f64)
    .accept_first_mouse(true)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .focusable(false)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn popup(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("ball-summary")
        .ok_or_else(|| "饮水详情窗口不可用".into())
}

pub fn hide(app: &AppHandle) -> Result<(), String> {
    app.state::<State>().lock().unwrap().content = None;
    popup(app)?.hide().map_err(|e| e.to_string())
}

// 移动时只更新原生窗口位置。只有跨过边界时才通知网页改变箭头方向。
pub fn follow(app: &AppHandle, content: Option<Content>) -> Result<(), String> {
    let state = app.state::<State>();
    if content.is_none() && state.lock().unwrap().content.is_none() {
        return Ok(());
    }
    let ball = app
        .get_webview_window("floating-ball")
        .ok_or("悬浮球窗口不可用")?;
    let Some(monitor) = ball.current_monitor().map_err(|e| e.to_string())? else {
        return Ok(());
    };
    let position = ball.outer_position().map_err(|e| e.to_string())?;
    let (side, position) = summary_position(position, monitor.work_area(), monitor.scale_factor());
    let popup = popup(app)?;
    popup.set_position(position).map_err(|e| e.to_string())?;
    let mut summary = state.lock().unwrap();
    if let Some(content) = content {
        summary.content = Some(content);
        summary.revision = summary.revision.wrapping_add(1);
        summary.side = side;
        let payload = summary.clone();
        drop(summary);
        popup
            .emit_to("ball-summary", "ball-summary-content", payload)
            .map_err(|e| e.to_string())?;
    } else if summary.side != side {
        summary.side = side;
        drop(summary);
        popup
            .emit_to("ball-summary", "ball-summary-side", side)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn set_ball_summary(window: WebviewWindow, content: Option<Content>) -> Result<(), String> {
    if window.label() != "floating-ball" {
        return Err("无效的饮水详情请求".into());
    }
    if let Some(content) = content {
        follow(window.app_handle(), Some(content))
    } else {
        hide(window.app_handle())
    }
}

// 首次加载时补取监听注册前的内容。完成渲染后再显示，过期响应不能重新打开已关闭的气泡。
#[tauri::command]
pub fn ball_summary_snapshot(state: tauri::State<State>) -> Summary {
    state.lock().unwrap().clone()
}

#[tauri::command]
pub fn present_ball_summary(
    window: WebviewWindow,
    state: tauri::State<State>,
    revision: u32,
) -> Result<(), String> {
    if window.label() != "ball-summary" {
        return Err("无效的饮水详情窗口".into());
    }
    let summary = state.lock().unwrap();
    if summary.revision != revision || summary.content.is_none() {
        return Ok(());
    }
    drop(summary);
    if !window.is_visible().map_err(|e| e.to_string())? {
        window.show().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn dismiss_ball_summary(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "ball-summary" {
        return Err("无效的饮水详情窗口".into());
    }
    hide(window.app_handle())?;
    window
        .emit_to("floating-ball", "dismiss-ball-summary", ())
        .map_err(|e| e.to_string())
}

pub fn smoke_check(app: &AppHandle) -> Result<(), String> {
    let ball = app
        .get_webview_window("floating-ball")
        .ok_or("悬浮球窗口不可用")?;
    let original = ball.outer_position().map_err(|e| e.to_string())?;
    let compact = ball.outer_size().map_err(|e| e.to_string())?;
    follow(
        app,
        Some(Content {
            character: crate::floating_ball::Character::Miaomiao,
            current: false,
            last: None,
            amount: 0,
            goal: 2000,
            text: "今日饮水".into(),
        }),
    )?;
    let popup = popup(app)?;
    let monitor = ball
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("未找到显示器")?;
    let area = monitor.work_area();
    let mut top_right = area.position;
    top_right.x += area.size.width.saturating_sub(compact.width) as i32;
    for target in [original, top_right, area.position, original] {
        ball.set_position(target).map_err(|e| e.to_string())?;
        let (side, expected) = summary_position(target, area, monitor.scale_factor());
        let until = std::time::Instant::now() + std::time::Duration::from_secs(3);
        loop {
            if popup.is_visible().unwrap_or(false)
                && popup.outer_position().ok() == Some(expected)
                && app.state::<State>().lock().unwrap().side == side
            {
                break;
            }
            if std::time::Instant::now() >= until {
                return Err(format!(
                    "饮水详情未跟随角色移动到 {side}，预期 {expected:?}，实际 {:?}，可见 {:?}",
                    popup.outer_position(),
                    popup.is_visible()
                ));
            }
            std::thread::sleep(std::time::Duration::from_millis(40));
        }
    }
    hide(app)?;
    if popup.is_visible().map_err(|e| e.to_string())?
        || ball.outer_position().map_err(|e| e.to_string())? != original
        || ball.outer_size().map_err(|e| e.to_string())? != compact
    {
        return Err("饮水详情窗口定位异常".into());
    }
    Ok(())
}

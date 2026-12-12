use std::{path::Path, sync::OnceLock};
use tauri::Manager;
use windows_sys::Win32::{
    Foundation::*,
    Storage::FileSystem::*,
    System::{LibraryLoader::*, Power::*, RemoteDesktop::*},
    UI::WindowsAndMessaging::*,
};
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    s.encode_wide().chain(Some(0)).collect()
}
pub fn replace(from: &Path, to: &Path) -> Result<(), String> {
    unsafe {
        if MoveFileExW(
            wide(from.as_os_str()).as_ptr(),
            wide(to.as_os_str()).as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        ) == 0
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
    }
    Ok(())
}
pub fn autostart(enabled: bool) -> Result<(), String> {
    let key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
        .map_err(|e| e.to_string())?
        .0;
    if enabled {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        key.set_value(
            "QingYinWaterReminder",
            &format!("\"{}\" --autostart", exe.display()),
        )
        .map_err(|e| e.to_string())?;
    } else {
        match key.delete_value("QingYinWaterReminder") {
            Ok(_) => (),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}
pub fn is_autostart() -> bool {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
        .and_then(|k| k.get_value::<String, _>("QingYinWaterReminder"))
        .is_ok()
}
pub fn raise(win: &tauri::WebviewWindow) {
    if let Ok(h) = win.hwnd() {
        unsafe {
            SetWindowPos(
                h.0 as HWND,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}
unsafe extern "system" fn proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if let Some(app) = APP.get() {
        match msg {
            WM_POWERBROADCAST => {
                if w == 4 {
                    crate::block(app, "suspend", true);
                } else if w == 7 || w == 18 {
                    crate::block(app, "suspend", false);
                } else if w == 0x8013 && l != 0 {
                    let value = std::ptr::read_unaligned((l as *const u8).add(20) as *const u32);
                    crate::block(app, "display", value == 0);
                }
            }
            WM_WTSSESSION_CHANGE => {
                if w == 7 {
                    crate::block(app, "lock", true);
                } else if w == 8 {
                    crate::block(app, "lock", false);
                }
            }
            _ => (),
        }
    }
    DefWindowProcW(hwnd, msg, w, l)
}
pub fn monitor(app: tauri::AppHandle) {
    let _ = APP.set(app.clone());
    std::thread::spawn(move || unsafe {
        let class = wide(std::ffi::OsStr::new("QingYinPowerMonitor"));
        let instance = GetModuleHandleW(std::ptr::null());
        let wc = WNDCLASSW {
            lpfnWndProc: Some(proc),
            hInstance: instance,
            lpszClassName: class.as_ptr(),
            ..std::mem::zeroed()
        };
        RegisterClassW(&wc);
        let hwnd = CreateWindowExW(
            0,
            class.as_ptr(),
            class.as_ptr(),
            0,
            0,
            0,
            0,
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            instance,
            std::ptr::null(),
        );
        let guid = windows_sys::core::GUID::from_u128(0x2b84c20e_ad23_4ddf_93db_05ffbd7efca5);
        let power = RegisterPowerSettingNotification(hwnd, &guid, 0);
        let session = WTSRegisterSessionNotification(hwnd, 0);
        {
            let shared = app.state::<crate::Shared>();
            let mut state = shared.lock().unwrap();
            state.display = if !hwnd.is_null() && power != 0 && session != 0 {
                "ready"
            } else {
                "unavailable"
            }
            .into();
        }
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if power != 0 {
            UnregisterPowerSettingNotification(power);
        }
        WTSUnRegisterSessionNotification(hwnd);
        DestroyWindow(hwnd);
    });
}

pub fn data_directory() -> Result<std::path::PathBuf, String> {
    std::env::var_os("APPDATA")
        .map(|p| std::path::PathBuf::from(p).join("water-reminder"))
        .ok_or("无法获取 APPDATA".into())
}

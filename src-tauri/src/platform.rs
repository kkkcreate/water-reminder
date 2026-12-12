#[cfg(target_os = "windows")]
#[path = "platform_windows.rs"]
mod implementation;
#[cfg(target_os = "macos")]
#[path = "platform_macos.rs"]
mod implementation;
pub use implementation::*;

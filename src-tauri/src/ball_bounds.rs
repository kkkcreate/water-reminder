#[cfg(target_os = "windows")]
#[path = "ball_bounds_windows.rs"]
mod implementation;
#[cfg(target_os = "macos")]
#[path = "ball_bounds_macos.rs"]
mod implementation;
pub use implementation::*;

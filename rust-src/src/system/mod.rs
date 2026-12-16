//! Windows system data and controls.

pub(crate) mod autostart;
pub(crate) mod backdrop;
pub(crate) mod banner_store;
pub(crate) mod banners;
pub(crate) mod bluetooth;
pub(crate) mod discord_rpc;
pub(crate) mod quick;
pub(crate) mod sound;
pub(crate) mod status;
pub(crate) mod sysinfo;
pub(crate) mod toggles;
pub(crate) mod tray;
pub(crate) mod wallpaper;
pub(crate) mod wifi;

use crate::apps;

#[tauri::command]
pub(crate) fn get_battery() -> status::Battery {
    status::battery()
}

#[tauri::command]
pub(crate) fn sys_stats() -> sysinfo::Stats {
    sysinfo::stats()
}

#[tauri::command]
pub(crate) fn net_speed() -> sysinfo::NetSpeed {
    sysinfo::net_speed()
}

/// System stats widget: click opens Task Manager.
#[tauri::command]
pub(crate) fn open_task_manager() {
    apps::launch("taskmgr.exe");
}

#[tauri::command]
pub(crate) fn get_start_with_windows(app: tauri::AppHandle) -> bool {
    crate::settings::load(&app).start_with_windows
}

/// Settings › Dock › Start with Windows.
#[tauri::command]
pub(crate) fn set_start_with_windows(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    autostart::apply(on)?;
    crate::settings::update(&app, |s| s.start_with_windows = on)
}

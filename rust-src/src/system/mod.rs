//! Windows system data and controls.

pub(crate) mod banner_store;
pub(crate) mod banners;
pub(crate) mod bluetooth;
pub(crate) mod quick;
pub(crate) mod sound;
pub(crate) mod status;
pub(crate) mod sysinfo;
pub(crate) mod tray;
pub(crate) mod wallpaper;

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

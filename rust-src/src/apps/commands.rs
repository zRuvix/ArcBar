use crate::{apps, bar::appbar, settings};
use tauri::{AppHandle, Emitter};

/// Pinned apps (your order) then running apps (order they opened).
#[tauri::command]
pub(crate) fn taskbar_items(app: AppHandle) -> Vec<apps::AppEntry> {
    apps::items(appbar::bar_hwnd(), &settings::load(&app).pinned)
}

/// Off the main thread: extraction can be slow (shell / COM for Store apps)
/// and must not stall the UI while the bar first loads.
#[tauri::command]
pub(crate) async fn get_icon(path: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || apps::icon(&path)).await.ok().flatten()
}

#[tauri::command]
pub(crate) fn activate_app(hwnd: isize) {
    apps::activate(hwnd);
}

#[tauri::command]
pub(crate) fn launch_app(path: String) {
    apps::launch(&path);
}

#[tauri::command]
pub(crate) fn place_pin(app: AppHandle, path: String, before: Option<String>) -> Result<(), String> {
    if settings::update(&app, |s| settings::place_pin(&mut s.pinned, path, before.as_deref()))? {
        let _ = app.emit("pinned-changed", ());
    }
    Ok(())
}

/// A tile was dropped: the row's new order (tile keys), pinned or not.
#[tauri::command]
pub(crate) fn set_row(keys: Vec<String>) {
    apps::set_row(keys);
}

#[tauri::command]
pub(crate) fn open_start() {
    apps::toggle_start();
}

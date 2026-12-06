use super::{flyout::{fit_flyout, toggle_flyout}, notifications};
use crate::{apps, bar::appbar};
use tauri::{AppHandle, Manager};

#[tauri::command]
pub(crate) async fn toggle_today(app: AppHandle) {
    toggle_flyout(&app, "today", "today-opened");
}

#[tauri::command]
pub(crate) async fn fit_today(app: AppHandle, width: f64, height: f64, show: bool) {
    fit_flyout(&app, "today", width, height, show);
}

#[tauri::command]
pub(crate) async fn get_notes() -> Vec<notifications::Note> {
    tauri::async_runtime::spawn_blocking(|| notifications::recent(40)).await.unwrap_or_default()
}

/// Clicked a notification: close the panel and bring up its app.
#[tauri::command]
pub(crate) async fn open_note(app: AppHandle, aumid: String) {
    if let Some(w) = app.get_webview_window("today") {
        let _ = w.hide();
    }
    let own = appbar::bar_hwnd();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        notifications::open_app(&aumid, &apps::windows_with_aumid(own));
    })
    .await;
}

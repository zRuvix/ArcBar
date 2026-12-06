//! Arcbar placement and desktop taskbar controls.

pub(crate) mod appbar;
pub(crate) mod taskbar;

use self::appbar::Edge;
use crate::settings;
use tauri::{AppHandle, Emitter};

#[tauri::command]
pub(crate) fn get_edge() -> Edge {
    appbar::current_edge()
}

#[tauri::command]
pub(crate) fn set_edge(app: AppHandle, edge: Edge) -> Result<(), String> {
    settings::update(&app, |s| s.edge = edge)?;
    appbar::set_edge(edge);
    // Move Windows' own taskbar to the same edge, as its Settings page would.
    // Off the UI thread: telling every window can wait on a hung app.
    std::thread::spawn(move || taskbar::follow_edge(edge));
    let _ = app.emit("edge-changed", edge);
    let _ = app.emit("dock-changed", ());
    Ok(())
}

#[derive(serde::Serialize)]
pub(crate) struct Dock {
    edge: Edge,
    hide_taskbar: bool,
}

#[tauri::command]
pub(crate) fn get_dock() -> Dock {
    Dock { edge: appbar::current_edge(), hide_taskbar: taskbar::is_hidden() }
}

#[tauri::command]
pub(crate) async fn set_hide_taskbar(app: AppHandle, hide: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        static CHANGE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _change = CHANGE.lock().unwrap();
        let previous = settings::update(&app, |s| std::mem::replace(&mut s.hide_taskbar, hide))?;
        let result = if hide { taskbar::hide() } else { taskbar::show() };
        let _ = app.run_on_main_thread(appbar::refresh);
        let _ = app.emit("dock-changed", ());
        if let Err(error) = result {
            settings::update(&app, |s| s.hide_taskbar = previous)
                .map_err(|save_error| format!("{error} {save_error}"))?;
            return Err(error);
        }
        Ok(())
    }).await.map_err(|error| error.to_string())?
}

/// Dragging an end of the bar: move it live; `save` on release.
#[tauri::command]
pub(crate) fn set_side_gap(app: AppHandle, gap: f64, save: bool) -> Result<(), String> {
    if save {
        settings::update(&app, |s| s.side_gap = appbar::clamp_side_gap(gap))?;
    }
    appbar::set_side_gap(gap);
    Ok(())
}

#[tauri::command]
pub(crate) fn get_side_gap(app: AppHandle) -> f64 {
    settings::load(&app).side_gap
}

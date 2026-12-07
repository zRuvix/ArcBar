//! Arcbar placement and desktop taskbar controls.

pub(crate) mod appbar;
pub(crate) mod taskbar;

use self::appbar::Edge;
use crate::settings;
use tauri::{AppHandle, Emitter, Manager};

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
    /// Bar height in logical pixels (`appbar::MIN_BAR_SIZE`–`MAX_BAR_SIZE`).
    size: u32,
}

#[tauri::command]
pub(crate) fn get_dock() -> Dock {
    Dock { edge: appbar::current_edge(), hide_taskbar: taskbar::is_hidden(), size: appbar::bar_size() }
}

/// Size the bar: its window, the screen strip it reserves and the zoom of its
/// page, together. The one place that does, so they never disagree.
pub(crate) fn apply_bar_size(app: &AppHandle, size: u32, reserve: bool) {
    let size = appbar::clamp_bar_size(size);
    // Zoom first, so a shrinking bar never shows its page cut off.
    if let Some(bar) = app.get_webview_window("bar") {
        let _ = bar.set_zoom(appbar::bar_zoom(size));
    }
    appbar::set_bar_size(size, reserve);
    // Widget panels already made take the new zoom; new ones zoom as they're
    // made (panels/flyout.rs). None is open now (they close when Settings
    // takes focus), and the next one sizes itself to the new zoom as it opens.
    for label in crate::panels::flyout::SCALED_PANELS {
        if let Some(panel) = app.get_webview_window(label) {
            let _ = panel.set_zoom(appbar::bar_zoom(size));
        }
    }
}

/// Settings › Dock › Size: dragging previews it (`save` false, only the bar
/// window changes); the release saves it and reserves the new strip.
#[tauri::command]
pub(crate) fn set_bar_size(app: AppHandle, size: u32, save: bool) -> Result<(), String> {
    let size = appbar::clamp_bar_size(size);
    if save {
        settings::update(&app, |s| s.bar_size = size)?;
    }
    apply_bar_size(&app, size, save);
    if save {
        let _ = app.emit("dock-changed", ());
    }
    Ok(())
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

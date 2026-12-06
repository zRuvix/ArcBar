//! Placement commands for widgets on the bar.

pub(crate) mod layout;
pub(crate) mod media;

use crate::settings;
use tauri::{AppHandle, Emitter};

#[tauri::command]
pub fn get_widgets(app: AppHandle) -> Vec<layout::WidgetPlace> {
    settings::load(&app).widgets
}

fn save_widgets(app: &AppHandle, edit: impl FnOnce(&mut settings::Settings)) -> Result<(), String> {
    let widgets = settings::update(app, |s| {
        edit(s);
        s.widgets.clone()
    })?;
    let _ = app.emit("widgets-changed", widgets);
    Ok(())
}

#[tauri::command]
pub fn add_widget(app: AppHandle, kind: String) -> Result<(), String> {
    if !layout::is_shipped_widget(&kind) {
        return Err(format!("Unknown widget: {kind}"));
    }
    save_widgets(&app, |s| layout::add_widget(s, &kind))
}

#[tauri::command]
pub fn remove_widget(app: AppHandle, kind: String) -> Result<(), String> {
    save_widgets(&app, |s| layout::remove_widget(s, &kind))
}

#[tauri::command]
pub fn move_widget(app: AppHandle, kind: String, zone: String, before: Option<String>) -> Result<(), String> {
    if !layout::ZONES.contains(&zone.as_str()) {
        return Err(format!("Unknown place on the bar: {zone}"));
    }
    save_widgets(&app, |s| layout::move_widget(&mut s.widgets, &kind, &zone, before.as_deref()))
}

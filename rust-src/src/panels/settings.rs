use super::window::BROWSER_ARGS;
use crate::settings as preferences;
use tauri::{
    window::{Effect, EffectsBuilder},
    AppHandle, Emitter, Manager, Theme, WebviewUrl, WebviewWindowBuilder,
};

/// Title of the Settings window. It's a normal app window, so the bar lists
/// it (apps.rs lets this one Arcbar window through).
pub(crate) const SETTINGS_TITLE: &str = "Arcbar Settings";

/// Settings is a normal app window: it stays open until you close it, goes
/// behind other windows like any app, and shows on the taskbar. Opening it
/// again brings the existing window forward (restored if minimized).
pub(crate) fn open_settings(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }
    let built = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("index.html".into()))
        .additional_browser_args(BROWSER_ARGS)
        .title(SETTINGS_TITLE)
        .inner_size(820.0, 520.0)
        .min_inner_size(640.0, 420.0)
        .center()
        .decorations(false)
        .transparent(true)
        .shadow(true) // Windows 11: rounded corners + soft shadow
        // Resize from any edge; no maximize (there's no button for it, and
        // double-clicking the header doesn't do it either).
        .resizable(true)
        .maximizable(false)
        // Hidden until the page has painted (`settings_ready`), so opening
        // never flashes an empty white window while the page loads.
        .visible(false)
        .focused(false)
        .theme(Some(Theme::Dark))
        .effects(EffectsBuilder::new().effect(Effect::Acrylic).build())
        .disable_drag_drop_handler()
        .build();
    match built {
        Ok(_) => {
            // If the page never reports in, show the window anyway.
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(1500));
                reveal_settings(&app);
            });
        }
        Err(e) => eprintln!("[arcbar] couldn't open Settings: {e}"),
    }
}

fn reveal_settings(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("settings") {
        if !w.is_visible().unwrap_or(true) {
            let _ = w.show();
            let _ = w.set_focus();
        }
    }
}

/// The Settings page has painted its first frame: show the window.
#[tauri::command]
pub(crate) fn settings_ready(app: AppHandle) {
    reveal_settings(&app);
}

#[tauri::command]
pub(crate) async fn open_settings_window(app: AppHandle) {
    open_settings(&app);
}

#[tauri::command]
pub(crate) fn get_appearance(app: AppHandle) -> preferences::Appearance {
    preferences::load(&app).appearance
}

#[tauri::command]
pub(crate) fn set_appearance(app: AppHandle, patch: preferences::AppearancePatch) -> Result<(), String> {
    let appearance = preferences::update(&app, |s| {
        patch.apply(&mut s.appearance);
        s.appearance.clone()
    })?;
    let _ = app.emit("appearance-changed", appearance);
    Ok(())
}

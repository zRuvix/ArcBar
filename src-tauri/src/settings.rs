//! Tiny JSON settings file in the app config dir.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::appbar::Edge;

#[derive(Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub edge: Edge,
    /// Hide the native Windows taskbar while Arcbar runs.
    pub hide_taskbar: bool,
    pub appearance: Appearance,
    /// Pinned app exe paths, in bar order.
    pub pinned: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Appearance {
    /// "liquid" | "black" (anything else, e.g. a retired style, reads as "liquid")
    pub style: String,
    /// CSS colour used for selection, active app, focus.
    pub accent: String,
    /// Draw a glass tile behind each app icon. Off = bigger bare icons.
    pub app_tiles: bool,
    /// Clicking the clock opens Arcbar's Today panel (calendar + notifications);
    /// off = Windows' own notification centre.
    pub own_panel: bool,
    /// Clicking the battery opens Arcbar's Quick panel (volume, brightness,
    /// Wi-Fi…); off = Windows' Quick Settings.
    pub own_quick: bool,
}

impl Default for Appearance {
    fn default() -> Self {
        Appearance { style: "liquid".into(), accent: "#0a84ff".into(), app_tiles: true, own_panel: true, own_quick: true }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            edge: Edge::Top,
            hide_taskbar: true,
            appearance: Appearance::default(),
            pinned: Vec::new(),
        }
    }
}

fn path(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

pub fn load(app: &AppHandle) -> Settings {
    let mut s: Settings = path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    if !matches!(s.appearance.style.as_str(), "liquid" | "black") {
        s.appearance.style = "liquid".into();
    }
    s
}

pub fn save(app: &AppHandle, settings: &Settings) {
    let Some(p) = path(app) else { return };
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_string_pretty(settings) {
        let _ = std::fs::write(p, json);
    }
}

/// Load, change, save.
pub fn update(app: &AppHandle, f: impl FnOnce(&mut Settings)) {
    let mut s = load(app);
    f(&mut s);
    save(app, &s);
}

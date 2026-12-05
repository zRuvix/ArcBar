//! Tiny JSON settings file in the app config dir.

use std::{fs::{self, OpenOptions}, io::{self, Write}, path::{Path, PathBuf}};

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

#[derive(Deserialize)]
pub struct AppearancePatch {
    style: Option<String>,
    accent: Option<String>,
    app_tiles: Option<bool>,
    own_panel: Option<bool>,
    own_quick: Option<bool>,
}

impl AppearancePatch {
    pub fn apply(self, appearance: &mut Appearance) {
        if let Some(style) = self.style { appearance.style = style; }
        if let Some(accent) = self.accent { appearance.accent = accent; }
        if let Some(app_tiles) = self.app_tiles { appearance.app_tiles = app_tiles; }
        if let Some(own_panel) = self.own_panel { appearance.own_panel = own_panel; }
        if let Some(own_quick) = self.own_quick { appearance.own_quick = own_quick; }
    }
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

fn path(app: &AppHandle) -> tauri::Result<PathBuf> {
    app.path().app_config_dir().map(|dir| dir.join("settings.json"))
}

pub fn load(app: &AppHandle) -> Settings {
    path(app).ok().and_then(|path| read(&path).ok()).unwrap_or_default()
}

fn read(path: &Path) -> io::Result<Settings> {
    let mut s: Settings = match fs::read_to_string(path) {
        Ok(json) => serde_json::from_str(&json).map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?,
        Err(error) if error.kind() == io::ErrorKind::NotFound => Settings::default(),
        Err(error) => return Err(error),
    };
    if !matches!(s.appearance.style.as_str(), "liquid" | "black") {
        s.appearance.style = "liquid".into();
    }
    Ok(s)
}

pub fn update<T>(app: &AppHandle, edit: impl FnOnce(&mut Settings) -> T) -> Result<T, String> {
    let path = path(app).map_err(|error| format!("Couldn't find Arcbar settings. {error}"))?;
    update_file(&path, edit).map_err(|error| format!("Couldn't save Arcbar settings. {error}"))
}

fn update_file<T>(path: &Path, edit: impl FnOnce(&mut Settings) -> T) -> io::Result<T> {
    fs::create_dir_all(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    // Lock a separate file so replacing settings.json remains atomic. Windows
    // releases the lock when the handle closes or its process exits.
    let lock = OpenOptions::new().read(true).write(true).create(true).truncate(false)
        .open(path.with_extension("lock"))?;
    lock.lock()?;
    let mut settings = read(path)?;
    let result = edit(&mut settings);

    let pending = path.with_extension("tmp");
    let json = serde_json::to_vec_pretty(&settings)?;
    let mut file = fs::File::create(&pending)?;
    file.write_all(&json)?;
    file.sync_all()?;
    drop(file);
    fs::rename(pending, path)?;
    Ok(result)
}

/// Move one pin while preserving any other entries, including unavailable apps.
pub fn place_pin(pinned: &mut Vec<String>, path: String, before: Option<&str>) {
    pinned.retain(|entry| !entry.eq_ignore_ascii_case(&path));
    let index = before.and_then(|target| pinned.iter().position(|entry| entry.eq_ignore_ascii_case(target)));
    pinned.insert(index.unwrap_or(pinned.len()), path);
}

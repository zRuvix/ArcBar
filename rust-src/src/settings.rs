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
    /// Empty space at each end of the bar, as a fraction of the screen width.
    pub side_gap: f64,
    /// Widgets on the bar, in order within each zone.
    pub widgets: Vec<WidgetPlace>,
    /// Default items (control button, battery, clock) taken off the bar in
    /// Settings, so loading the file doesn't put them back.
    pub removed_defaults: Vec<String>,
}

/// One item on the bar after the apps: what it is and which part of the bar
/// it sits in. Drag any of them to any place, in any order.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct WidgetPlace {
    /// A widget from Settings ("spotify") or a built-in item ("tray", "battery", "clock").
    pub kind: String,
    /// "left" (after the apps) | "center" | "right"
    pub zone: String,
}

/// Widgets you add and remove in Settings.
pub const WIDGET_KINDS: &[&str] = &["spotify", "system", "network", "focus"];
/// Items on the bar by default, in their default order at the right end.
/// Like any widget they can be moved or removed (and added back) in Settings.
pub const BUILTIN_KINDS: &[&str] = &["tray", "battery", "clock"];
pub const ZONES: &[&str] = &["left", "center", "right"];

pub fn is_builtin(kind: &str) -> bool {
    BUILTIN_KINDS.contains(&kind)
}

/// Put back any default item missing from the list (a file from before they
/// could move, or a hand-edited one), at the right end — unless it was removed
/// on purpose.
fn ensure_builtins(widgets: &mut Vec<WidgetPlace>, removed: &[String]) {
    for kind in BUILTIN_KINDS {
        if !widgets.iter().any(|w| w.kind == *kind) && !removed.iter().any(|r| r == kind) {
            widgets.push(WidgetPlace { kind: (*kind).into(), zone: "right".into() });
        }
    }
}

/// Add a widget at the right; a no-op if it's already there. A widget lands
/// just before the default items there (where widgets always have, before the
/// control button); a default item goes back into its default order.
pub fn add_widget(s: &mut Settings, kind: &str) {
    s.removed_defaults.retain(|r| r != kind);
    let widgets = &mut s.widgets;
    if widgets.iter().any(|w| w.kind == kind) { return; }
    let rank = |k: &str| BUILTIN_KINDS.iter().position(|b| *b == k);
    let at = match rank(kind) {
        // Before the first default item at the right that comes after it.
        Some(mine) => widgets.iter().position(|w| w.zone == "right" && rank(&w.kind).is_some_and(|r| r > mine)),
        None => widgets.iter().position(|w| w.zone == "right" && is_builtin(&w.kind)),
    };
    widgets.insert(at.unwrap_or(widgets.len()), WidgetPlace { kind: kind.into(), zone: "right".into() });
}

/// Take a widget off the bar. A default item is remembered as removed.
pub fn remove_widget(s: &mut Settings, kind: &str) {
    s.widgets.retain(|w| w.kind != kind);
    if is_builtin(kind) && !s.removed_defaults.iter().any(|r| r == kind) {
        s.removed_defaults.push(kind.into());
    }
}

/// Move a widget into `zone`, just before `before` (another widget's kind) or last.
pub fn move_widget(widgets: &mut Vec<WidgetPlace>, kind: &str, zone: &str, before: Option<&str>) {
    let Some(from) = widgets.iter().position(|w| w.kind == kind) else { return };
    let mut moved = widgets.remove(from);
    moved.zone = zone.into();
    let index = before
        .and_then(|b| widgets.iter().position(|w| w.kind == b && w.zone == zone))
        .unwrap_or(widgets.len());
    widgets.insert(index, moved);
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
    /// Space between app icons: "normal" | "compact".
    pub app_spacing: String,
}

#[derive(Deserialize)]
pub struct AppearancePatch {
    style: Option<String>,
    accent: Option<String>,
    app_tiles: Option<bool>,
    own_panel: Option<bool>,
    own_quick: Option<bool>,
    app_spacing: Option<String>,
}

impl AppearancePatch {
    pub fn apply(self, appearance: &mut Appearance) {
        if let Some(style) = self.style { appearance.style = style; }
        if let Some(accent) = self.accent { appearance.accent = accent; }
        if let Some(app_tiles) = self.app_tiles { appearance.app_tiles = app_tiles; }
        if let Some(own_panel) = self.own_panel { appearance.own_panel = own_panel; }
        if let Some(own_quick) = self.own_quick { appearance.own_quick = own_quick; }
        if let Some(spacing) = self.app_spacing { appearance.app_spacing = spacing; }
    }
}

impl Default for Appearance {
    fn default() -> Self {
        Appearance { style: "liquid".into(), accent: "#0a84ff".into(), app_tiles: true, own_panel: true, own_quick: true, app_spacing: "normal".into() }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            edge: Edge::Top,
            hide_taskbar: true,
            appearance: Appearance::default(),
            pinned: Vec::new(),
            side_gap: crate::appbar::DEFAULT_SIDE_GAP,
            widgets: {
                let mut w = Vec::new();
                ensure_builtins(&mut w, &[]);
                w
            },
            removed_defaults: Vec::new(),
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
    s.side_gap = crate::appbar::clamp_side_gap(s.side_gap);
    if !matches!(s.appearance.app_spacing.as_str(), "normal" | "compact") {
        s.appearance.app_spacing = "normal".into();
    }
    // Drop unknown widgets, duplicates and bad zones from a hand-edited file.
    let mut seen = Vec::new();
    s.widgets.retain(|w| {
        let known = WIDGET_KINDS.contains(&w.kind.as_str()) || is_builtin(&w.kind);
        let keep = known && !seen.contains(&w.kind);
        seen.push(w.kind.clone());
        keep
    });
    for w in &mut s.widgets {
        if !ZONES.contains(&w.zone.as_str()) { w.zone = "right".into(); }
    }
    s.removed_defaults.retain(|r| is_builtin(r));
    ensure_builtins(&mut s.widgets, &s.removed_defaults);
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
/// Only moves: an app that isn't pinned stays unpinned (pinning is an explicit
/// choice from the app's menu). Returns whether anything moved.
pub fn place_pin(pinned: &mut Vec<String>, path: String, before: Option<&str>) -> bool {
    if !pinned.iter().any(|entry| entry.eq_ignore_ascii_case(&path)) {
        return false;
    }
    pinned.retain(|entry| !entry.eq_ignore_ascii_case(&path));
    let index = before.and_then(|target| pinned.iter().position(|entry| entry.eq_ignore_ascii_case(target)));
    pinned.insert(index.unwrap_or(pinned.len()), path);
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::mpsc, thread, time::Duration};

    struct TestFile(PathBuf);

    impl TestFile {
        fn new() -> Self {
            let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
            let dir = std::env::temp_dir().join(format!("arcbar-settings-{}-{nonce}", std::process::id()));
            fs::create_dir(&dir).unwrap();
            Self(dir.join("settings.json"))
        }
    }

    impl Drop for TestFile {
        fn drop(&mut self) {
            for ext in ["json", "tmp", "lock"] {
                let path = self.0.with_extension(ext);
                let _ = fs::remove_file(&path);
                let _ = fs::remove_dir(&path);
            }
            let _ = fs::remove_dir(self.0.parent().unwrap());
        }
    }

    #[test]
    fn concurrent_updates_keep_both_changes() {
        let path = TestFile::new();
        let (first_ready, first_wait) = mpsc::channel();
        let (first_release, first_finish) = mpsc::channel();
        let (second_ready, second_wait) = mpsc::channel();

        thread::scope(|scope| {
            let first_path = &path.0;
            let first = scope.spawn(move || update_file(first_path, |s| {
                s.pinned.push("Example.exe".into());
                first_ready.send(()).unwrap();
                first_finish.recv().unwrap();
            }));
            first_wait.recv().unwrap();

            let second_path = &path.0;
            let second = scope.spawn(move || update_file(second_path, |s| {
                s.edge = Edge::Bottom;
                second_ready.send(()).unwrap();
            }));
            let entered_while_locked = second_wait.recv_timeout(Duration::from_millis(100)).is_ok();
            first_release.send(()).unwrap();
            first.join().unwrap().unwrap();
            second.join().unwrap().unwrap();
            assert!(!entered_while_locked);
        });

        let saved = read(&path.0).unwrap();
        assert!(saved.edge == Edge::Bottom);
        assert_eq!(saved.pinned, ["Example.exe"]);
    }

    #[test]
    fn failed_save_leaves_the_previous_settings_readable() {
        let path = TestFile::new();
        update_file(&path.0, |s| s.edge = Edge::Bottom).unwrap();
        fs::create_dir(path.0.with_extension("tmp")).unwrap();
        assert!(update_file(&path.0, |s| s.edge = Edge::Top).is_err());
        assert!(read(&path.0).unwrap().edge == Edge::Bottom);
    }

    #[test]
    fn widgets_add_once_and_move_between_zones() {
        let mut s = Settings { widgets: Vec::new(), ..Settings::default() };
        add_widget(&mut s, "spotify");
        add_widget(&mut s, "spotify");
        let widgets = &mut s.widgets;
        assert_eq!(widgets.len(), 1);
        assert_eq!(widgets[0].zone, "right");
        move_widget(widgets, "spotify", "center", None);
        assert_eq!(widgets[0].zone, "center");
        move_widget(widgets, "missing", "left", None);
        assert_eq!(widgets[0].zone, "center");
    }

    #[test]
    fn moving_one_pin_keeps_other_pins() {
        let mut pinned = vec!["unavailable.exe".into(), "b.exe".into(), "c.exe".into()];
        place_pin(&mut pinned, "C.exe".into(), Some("B.exe"));
        assert_eq!(pinned, ["unavailable.exe", "C.exe", "b.exe"]);
    }

    #[test]
    fn defaults_move_freely_and_can_be_removed_and_added_back() {
        let mut s = Settings::default();
        let kinds = |s: &Settings| s.widgets.iter().map(|x| x.kind.clone()).collect::<Vec<_>>();
        assert_eq!(kinds(&s), ["tray", "battery", "clock"]);
        // A new widget lands before the defaults, as it always has.
        add_widget(&mut s, "spotify");
        assert_eq!(kinds(&s), ["spotify", "tray", "battery", "clock"]);
        // Any order: the clock to the middle, the battery before Spotify.
        move_widget(&mut s.widgets, "clock", "center", None);
        move_widget(&mut s.widgets, "battery", "right", Some("spotify"));
        assert_eq!(kinds(&s), ["battery", "spotify", "tray", "clock"]);
        assert_eq!(s.widgets[3].zone, "center");
        // Removing a default sticks…
        remove_widget(&mut s, "tray");
        remove_widget(&mut s, "spotify");
        assert_eq!(kinds(&s), ["battery", "clock"]);
        let mut widgets = s.widgets.clone();
        ensure_builtins(&mut widgets, &s.removed_defaults);
        assert_eq!(widgets.len(), 2);
        // …until it's added back, into its default place at the right.
        move_widget(&mut s.widgets, "battery", "right", None);
        add_widget(&mut s, "tray");
        assert_eq!(kinds(&s), ["clock", "tray", "battery"]);
        assert!(s.removed_defaults.is_empty());
    }

    #[test]
    fn placing_an_unpinned_app_does_not_pin_it() {
        let mut pinned: Vec<String> = vec!["a.exe".into(), "b.exe".into()];
        assert!(!place_pin(&mut pinned, "new.exe".into(), Some("b.exe")));
        assert_eq!(pinned, ["a.exe", "b.exe"]);
    }
}

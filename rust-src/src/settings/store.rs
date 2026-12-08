//! Atomic JSON settings storage and backwards-compatible loading.

use super::Settings;
use crate::{bar::appbar, widgets::layout};
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

fn path(app: &AppHandle) -> tauri::Result<PathBuf> {
    app.path().app_config_dir().map(|dir| dir.join("settings.json"))
}

/// No settings saved yet: Arcbar has never run for this user.
pub fn is_first_run(app: &AppHandle) -> bool {
    path(app).is_ok_and(|p| !p.exists())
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
    if !super::THEMES.contains(&s.appearance.style.as_str()) {
        s.appearance.style = "liquid".into();
    }
    s.appearance.custom_theme = s.appearance.custom_theme.clone().checked().unwrap_or_default();
    s.side_gap = appbar::clamp_side_gap(s.side_gap);
    s.bar_size = appbar::clamp_bar_size(s.bar_size);
    if !matches!(s.appearance.app_spacing.as_str(), "normal" | "compact") {
        s.appearance.app_spacing = "normal".into();
    }
    let a = &mut s.appearance;
    let gap = a.app_gap.unwrap_or(if a.app_spacing == "compact" { 2 } else { super::DEFAULT_APP_GAP });
    a.app_gap = Some(gap.min(super::MAX_APP_GAP));
    if !super::START_ICONS.contains(&a.start_icon.as_str()) {
        a.start_icon = "classic".into();
    }
    layout::normalize(&mut s);
    Ok(s)
}

pub fn update<T>(app: &AppHandle, edit: impl FnOnce(&mut Settings) -> T) -> Result<T, String> {
    try_update(app, |settings| Ok(edit(settings)))
}

pub fn try_update<T>(
    app: &AppHandle,
    edit: impl FnOnce(&mut Settings) -> io::Result<T>,
) -> Result<T, String> {
    let path = path(app).map_err(|error| format!("Couldn't find Arcbar settings. {error}"))?;
    update_file(&path, edit).map_err(|error| format!("Couldn't save Arcbar settings. {error}"))
}

fn update_file<T>(path: &Path, edit: impl FnOnce(&mut Settings) -> io::Result<T>) -> io::Result<T> {
    fs::create_dir_all(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    // Lock a separate file so replacing settings.json remains atomic. Windows
    // releases the lock when the handle closes or its process exits.
    let lock = OpenOptions::new().read(true).write(true).create(true).truncate(false)
        .open(path.with_extension("lock"))?;
    lock.lock()?;
    let mut settings = read(path)?;
    let result = edit(&mut settings)?;

    let pending = path.with_extension("tmp");
    let json = serde_json::to_vec_pretty(&settings)?;
    let mut file = fs::File::create(&pending)?;
    file.write_all(&json)?;
    file.sync_all()?;
    drop(file);
    fs::rename(pending, path)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bar::appbar::Edge;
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
                Ok(())
            }));
            first_wait.recv().unwrap();

            let second_path = &path.0;
            let second = scope.spawn(move || update_file(second_path, |s| {
                s.edge = Edge::Bottom;
                second_ready.send(()).unwrap();
                Ok(())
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
    fn bar_size_defaults_for_old_files_and_stays_in_range() {
        let path = TestFile::new();
        fs::write(&path.0, r#"{"edge":"top"}"#).unwrap();
        assert_eq!(read(&path.0).unwrap().bar_size, appbar::DEFAULT_BAR_SIZE);
        fs::write(&path.0, r#"{"bar_size":4000}"#).unwrap();
        assert_eq!(read(&path.0).unwrap().bar_size, appbar::MAX_BAR_SIZE);
        fs::write(&path.0, r#"{"bar_size":3}"#).unwrap();
        assert_eq!(read(&path.0).unwrap().bar_size, appbar::MIN_BAR_SIZE);
        update_file(&path.0, |s| { s.bar_size = 64; Ok(()) }).unwrap();
        assert_eq!(read(&path.0).unwrap().bar_size, 64);
    }

    #[test]
    fn failed_save_leaves_the_previous_settings_readable() {
        let path = TestFile::new();
        update_file(&path.0, |s| { s.edge = Edge::Bottom; Ok(()) }).unwrap();
        fs::create_dir(path.0.with_extension("tmp")).unwrap();
        assert!(update_file(&path.0, |s| { s.edge = Edge::Top; Ok(()) }).is_err());
        assert!(read(&path.0).unwrap().edge == Edge::Bottom);
    }

    #[test]
    fn installed_widget_layout_survives_reload_with_legacy_settings() {
        let path = TestFile::new();
        fs::write(&path.0, r#"{"widgets":[{"kind":"clock","zone":"center"}],"removed_defaults":["tray"]}"#).unwrap();
        let manifest = serde_json::from_str(include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../widgets/examples/utc-clock.json"))).unwrap();

        update_file(&path.0, |settings| {
            settings.installed_widgets.push(manifest);
            layout::add_widget(settings, "example.utc-clock");
            layout::move_widget(&mut settings.widgets, "example.utc-clock", "left", None);
            Ok(())
        }).unwrap();
        let loaded = read(&path.0).unwrap();

        assert_eq!(loaded.installed_widgets[0].id, "example.utc-clock");
        // Widgets load packed into one group, in the order they showed in:
        // the one moved to "left" first, then "center", then the rest.
        assert!(loaded.widgets.iter().all(|place| place.zone == "right"));
        assert_eq!(loaded.widgets[0].kind, "example.utc-clock");
        assert_eq!(loaded.widgets[1].kind, "clock");
        assert!(!loaded.widgets.iter().any(|place| place.kind == "tray"));
    }
}

use super::window::BROWSER_ARGS;
use crate::settings as preferences;
use base64::Engine;
use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{
    window::{Effect, EffectsBuilder},
    AppHandle, Emitter, Manager, Theme, WebviewUrl, WebviewWindowBuilder,
};

/// Title of the Settings window. It's a normal app window, so the bar lists
/// it (apps.rs lets this one Arcbar window through).
pub(crate) const SETTINGS_TITLE: &str = "Arcbar Settings";

/// Whether Settings should be on screen: set by opening it, cleared by closing
/// it. A window built ahead of time (`prewarm_settings`) stays hidden until then.
static WANTED: AtomicBool = AtomicBool::new(false);

/// Settings is a normal app window: it goes behind other windows like any app
/// and shows on the taskbar. It's built once, hidden, after start-up, and
/// closing only hides it, so opening it is instant every time. Opening it
/// again brings the window forward (restored if minimized).
pub(crate) fn open_settings(app: &AppHandle) {
    WANTED.store(true, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }
    if build_settings(app) {
        // If the page never reports in, show the window anyway.
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(1500));
            reveal_settings(&app);
        });
    }
}

/// Build the Settings window ahead of time, hidden, so its first opening is
/// as quick as every other.
pub(crate) fn prewarm_settings(app: &AppHandle) {
    let app = app.clone();
    let _ = app.clone().run_on_main_thread(move || {
        if app.get_webview_window("settings").is_none() {
            build_settings(&app);
        }
    });
}

/// Close Settings: hide it, keeping the page loaded for next time.
pub(crate) fn hide_settings(app: &AppHandle) {
    WANTED.store(false, Ordering::SeqCst);
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.hide();
    }
}

fn build_settings(app: &AppHandle) -> bool {
    let built = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("index.html".into()))
        .additional_browser_args(BROWSER_ARGS)
        .title(SETTINGS_TITLE)
        // Opens at this size (logical pixels, so it scales with each
        // display's DPI); drag any edge or corner to resize it, down to a
        // size where every page still fits. It isn't maximized (there's no
        // button for it, and double-clicking the header doesn't do it).
        .inner_size(820.0, 520.0)
        .min_inner_size(720.0, 460.0)
        .center()
        .decorations(false)
        .transparent(true)
        .shadow(true) // Windows 11: rounded corners + soft shadow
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
        Ok(_) => true,
        Err(e) => {
            eprintln!("[arcbar] couldn't open Settings: {e}");
            false
        }
    }
}

fn reveal_settings(app: &AppHandle) {
    if !WANTED.load(Ordering::SeqCst) {
        return;
    }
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

// ------------------------------------------------------------- custom Start icon

/// Your own Start icon: a square PNG next to settings.json. Settings crops and
/// scales the picture to 256 × 256 before sending it, so it stays small.
fn custom_icon_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("start-icon.png"))
        .map_err(|error| format!("Couldn't find Arcbar's settings folder. {error}"))
}

const PNG_DATA_URL: &str = "data:image/png;base64,";
const MAX_ICON_BYTES: usize = 2 * 1024 * 1024;

/// The custom icon as a data URL, if there is one.
#[tauri::command]
pub(crate) fn get_custom_start_icon(app: AppHandle) -> Option<String> {
    let bytes = fs::read(custom_icon_path(&app).ok()?).ok()?;
    Some(format!("{PNG_DATA_URL}{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

fn set_start_icon(app: &AppHandle, id: &str) -> Result<(), String> {
    let appearance = preferences::update(app, |s| {
        s.appearance.start_icon = id.into();
        s.appearance.clone()
    })?;
    let _ = app.emit("appearance-changed", appearance);
    Ok(())
}

/// Save a new custom icon (a PNG data URL) and use it.
#[tauri::command]
pub(crate) fn set_custom_start_icon(app: AppHandle, data_url: String) -> Result<(), String> {
    let encoded = data_url.strip_prefix(PNG_DATA_URL).ok_or("The icon must be a PNG image.")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| "Couldn't read that image.".to_string())?;
    if !bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        return Err("The icon must be a PNG image.".into());
    }
    if bytes.len() > MAX_ICON_BYTES {
        return Err("That image is too large. Use one under 2 MB.".into());
    }
    let path = custom_icon_path(&app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|error| format!("Couldn't save the icon. {error}"))?;
    }
    fs::write(&path, bytes).map_err(|error| format!("Couldn't save the icon. {error}"))?;
    let _ = app.emit("start-icon-changed", ());
    set_start_icon(&app, "custom")
}

/// Delete the custom icon; the bar goes back to the default if it was in use.
#[tauri::command]
pub(crate) fn remove_custom_start_icon(app: AppHandle) -> Result<(), String> {
    let path = custom_icon_path(&app)?;
    match fs::remove_file(&path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("Couldn't remove the icon. {error}")),
    }
    let _ = app.emit("start-icon-changed", ());
    if preferences::load(&app).appearance.start_icon == "custom" {
        set_start_icon(&app, "classic")?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn set_appearance(app: AppHandle, patch: preferences::AppearancePatch) -> Result<(), String> {
    let appearance = preferences::update(&app, |s| {
        patch.apply(&mut s.appearance);
        s.appearance.clone()
    })?;
    crate::system::discord_rpc::set_enabled(appearance.discord_presence);
    let _ = app.emit("appearance-changed", appearance);
    Ok(())
}

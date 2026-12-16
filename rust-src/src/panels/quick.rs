use super::flyout::{fit_flyout, toggle_flyout};
use crate::{apps, system::{bluetooth, quick as controls, sound, toggles, tray, wifi}};
use tauri::{AppHandle, Manager};

#[tauri::command]
pub(crate) async fn toggle_quick(app: AppHandle) {
    toggle_flyout(&app, "quick", "quick-opened");
}

#[tauri::command]
pub(crate) async fn fit_quick(app: AppHandle, width: f64, height: f64, show: bool) {
    fit_flyout(&app, "quick", width, height, show);
}

#[tauri::command]
pub(crate) async fn quick_state() -> controls::State {
    tauri::async_runtime::spawn_blocking(controls::state).await.unwrap_or_default()
}

#[tauri::command]
pub(crate) async fn set_volume(level: f32) {
    let _ = tauri::async_runtime::spawn_blocking(move || controls::set_volume(level)).await;
}

#[tauri::command]
pub(crate) async fn set_mute(muted: bool) {
    let _ = tauri::async_runtime::spawn_blocking(move || controls::set_mute(muted)).await;
}

/// Sound page: output devices, the default one first.
#[tauri::command]
pub(crate) async fn sound_outputs() -> Vec<sound::Output> {
    tauri::async_runtime::spawn_blocking(sound::outputs).await.unwrap_or_default()
}

#[tauri::command]
pub(crate) async fn set_sound_output(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || sound::set_output(&id)).await.map_err(|e| e.to_string())?
}

/// Sound page: each app's volume on the default output.
#[tauri::command]
pub(crate) async fn sound_mixer() -> Vec<sound::AppVolume> {
    tauri::async_runtime::spawn_blocking(sound::mixer).await.unwrap_or_default()
}

#[tauri::command]
pub(crate) async fn set_app_volume(key: String, level: f32) {
    let _ = tauri::async_runtime::spawn_blocking(move || sound::set_app_volume(&key, level)).await;
}

#[tauri::command]
pub(crate) async fn set_app_mute(key: String, muted: bool) {
    let _ = tauri::async_runtime::spawn_blocking(move || sound::set_app_mute(&key, muted)).await;
}

#[tauri::command]
pub(crate) async fn set_brightness(level: u8) {
    let _ = tauri::async_runtime::spawn_blocking(move || controls::set_brightness(level)).await;
}

#[tauri::command]
pub(crate) async fn set_radio(kind: String, on: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || controls::set_radio(&kind, on)).await.map_err(|error| error.to_string())?
}

/// `kind`: "night_light", "dark_mode" or "stay_awake".
#[tauri::command]
pub(crate) async fn set_quick_toggle(kind: String, on: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || toggles::set(&kind, on)).await.map_err(|error| error.to_string())?
}

/// Wi-Fi page: the networks in range; `scan` also looks for new ones.
#[tauri::command]
pub(crate) async fn wifi_networks(scan: bool) -> wifi::Networks {
    tauri::async_runtime::spawn_blocking(move || wifi::networks(scan)).await.unwrap_or_default()
}

/// Join a network (its id from `wifi_networks`), with a password if it's new.
#[tauri::command]
pub(crate) async fn wifi_connect(id: String, password: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || wifi::connect(&id, password.as_deref())).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn wifi_disconnect() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(wifi::disconnect).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn bt_devices() -> Vec<bluetooth::Device> {
    tauri::async_runtime::spawn_blocking(bluetooth::devices).await.unwrap_or_default()
}

/// Connect or disconnect a Bluetooth audio device; false if no driver took it.
#[tauri::command]
pub(crate) async fn bt_connect(id: String, on: bool) -> bool {
    tauri::async_runtime::spawn_blocking(move || bluetooth::set_connected(&id, on)).await.unwrap_or(false)
}

/// Open a Windows Settings page (`ms-settings:…`), Win+P (`project`) or the
/// screen snip (`snip`), or lock the PC (`lock`), and close the panel.
#[tauri::command]
pub(crate) async fn open_system(app: AppHandle, target: String) {
    if let Some(w) = app.get_webview_window("quick") {
        let _ = w.hide();
    }
    match target.as_str() {
        "project" => apps::press_win(0x50),
        "snip" => apps::launch("ms-screenclip:"),
        "lock" => {
            let _ = unsafe { windows::Win32::System::Shutdown::LockWorkStation() };
        }
        t if t.starts_with("ms-settings:") => apps::launch(t),
        _ => {}
    }
}

#[tauri::command]
pub(crate) async fn get_tray_apps() -> Vec<tray::TrayApp> {
    tauri::async_runtime::spawn_blocking(tray::list).await.unwrap_or_default()
}

#[tauri::command]
/// Clicked a background app in the Quick panel: close the panel, open the app.
pub(crate) async fn tray_open(app: AppHandle, path: String) {
    if let Some(w) = app.get_webview_window("quick") {
        let _ = w.hide();
    }
    let _ = tauri::async_runtime::spawn_blocking(move || tray::open(&path)).await;
}

#[tauri::command]
pub(crate) async fn tray_quit(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || tray::quit(&path)).await.map_err(|error| error.to_string())?
}

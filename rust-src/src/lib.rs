mod appbar;
mod bluetooth;
mod discord;
mod media;
mod apps;
mod settings;
mod shellhook;
mod snapshot;
mod sound;
mod status;
mod sysinfo;
mod notifications;
mod preview;
mod quick;
mod taskbar;
mod tray;
mod wallpaper;

use appbar::Edge;
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    window::{Effect, EffectsBuilder},
    AppHandle, Emitter, Manager, RunEvent, Theme, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

/// WebView2 arguments for every Arcbar window (the bar's are in
/// tauri.conf.json and must match exactly — WebView2 only lets windows share
/// one engine when they start it the same way).
///
/// By default each window gets its own renderer process (~120 MB each). All
/// our windows are the same site, so `--process-per-site` (and a limit of one
/// renderer) runs them all in a single process. The first flag repeats
/// Tauri's defaults, which custom arguments replace.
pub(crate) const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --process-per-site --renderer-process-limit=1";

#[tauri::command]
fn get_edge() -> Edge {
    appbar::current_edge()
}

#[tauri::command]
fn set_edge(app: AppHandle, edge: Edge) -> Result<(), String> {
    settings::update(&app, |s| s.edge = edge)?;
    appbar::set_edge(edge);
    // Move Windows' own taskbar to the same edge, as its Settings page would.
    // Off the UI thread: telling every window can wait on a hung app.
    std::thread::spawn(move || taskbar::follow_edge(edge));
    let _ = app.emit("edge-changed", edge);
    let _ = app.emit("dock-changed", ());
    Ok(())
}

#[tauri::command]
fn get_battery() -> status::Battery {
    status::battery()
}

/// Pinned apps (your order) then running apps (order they opened).
#[tauri::command]
fn taskbar_items(app: AppHandle) -> Vec<apps::AppEntry> {
    apps::items(appbar::bar_hwnd(), &settings::load(&app).pinned)
}

/// Off the main thread: extraction can be slow (shell / COM for Store apps)
/// and must not stall the UI while the bar first loads.
#[tauri::command]
async fn get_icon(path: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || apps::icon(&path)).await.ok().flatten()
}

#[tauri::command]
fn activate_app(hwnd: isize) {
    apps::activate(hwnd);
}

#[tauri::command]
fn launch_app(path: String) {
    apps::launch(&path);
}

#[tauri::command]
fn place_pin(app: AppHandle, path: String, before: Option<String>) -> Result<(), String> {
    if settings::update(&app, |s| settings::place_pin(&mut s.pinned, path, before.as_deref()))? {
        let _ = app.emit("pinned-changed", ());
    }
    Ok(())
}

/// A tile was dropped: the row's new order (tile keys), pinned or not.
#[tauri::command]
fn set_row(keys: Vec<String>) {
    apps::set_row(keys);
}

#[tauri::command]
fn open_start() {
    apps::toggle_start();
}

/// What a right-click on an app tile acts on.
struct AppTarget {
    path: String,
    windows: Vec<isize>,
}
static APP_TARGET: std::sync::Mutex<Option<AppTarget>> = std::sync::Mutex::new(None);

/// Right-click on an app: Pin/Unpin, New window, Close — in the same frosted
/// popup as the bar menu.
#[tauri::command]
fn app_menu(app: AppHandle, path: String, windows: Vec<isize>, pinned: bool, pinnable: bool) {
    let mut items = Vec::new();
    if pinnable {
        items.push(if pinned {
            MenuEntry::item("app:unpin", "Unpin from taskbar", "unpin")
        } else {
            MenuEntry::item("app:pin", "Pin to taskbar", "pin")
        });
        items.push(MenuEntry::item("app:new", "New window", "new"));
    }
    if !windows.is_empty() {
        if !items.is_empty() {
            items.push(MenuEntry::separator());
        }
        let label = if windows.len() > 1 { "Close all windows" } else { "Close window" };
        items.push(MenuEntry::danger("app:close", label, "close"));
        // Force-quit, like the Windows taskbar's End task (not for File
        // Explorer or Arcbar itself — see apps::can_end_task).
        if apps::can_end_task(&windows) {
            items.push(MenuEntry::danger("app:endtask", "End task", "endtask"));
        }
    }
    *APP_TARGET.lock().unwrap() = Some(AppTarget { path, windows });
    open_popup_menu(&app, items);
}

fn on_app_menu(app: &AppHandle, id: &str) {
    let Some(t) = APP_TARGET.lock().unwrap().take() else { return };
    let result = match id {
        "app:pin" => settings::update(app, |s| {
            if !s.pinned.iter().any(|p| p.eq_ignore_ascii_case(&t.path)) {
                s.pinned.push(t.path.clone());
            }
        }),
        "app:unpin" => settings::update(app, |s| s.pinned.retain(|p| !p.eq_ignore_ascii_case(&t.path))),
        "app:new" => return apps::launch(&t.path),
        "app:close" => {
            apps::close_windows(&t.windows);
            return;
        }
        "app:endtask" => {
            // The bar breaks the tile into pixels as the app goes.
            if apps::end_task(&t.windows) > 0 {
                let _ = app.emit_to("bar", "app-ended", t.path.clone());
            }
            return;
        }
        _ => return,
    };
    match result {
        Ok(()) => { let _ = app.emit("pinned-changed", ()); }
        Err(error) => { let _ = app.emit_to("bar", "pin-error", error); }
    }
}

// ------------------------------------------------------------- popup menu

/// One row of the popup menu. `icon` names a reicon glyph on the page side;
/// an empty `id` is a separator.
#[derive(serde::Serialize, Clone)]
struct MenuEntry {
    id: String,
    label: String,
    icon: String,
    danger: bool,
}

impl MenuEntry {
    fn item(id: &str, label: &str, icon: &str) -> Self {
        MenuEntry { id: id.into(), label: label.into(), icon: icon.into(), danger: false }
    }
    fn danger(id: &str, label: &str, icon: &str) -> Self {
        MenuEntry { danger: true, ..Self::item(id, label, icon) }
    }
    fn separator() -> Self {
        Self::item("", "", "")
    }
}

/// Right-click on the bar opens the same menu as the tray icon
/// (the tray is gone while the Windows taskbar is hidden).
#[tauri::command]
fn show_menu(app: AppHandle) {
    open_bar_menu(&app);
}

fn open_bar_menu(app: &AppHandle) {
    open_popup_menu(
        app,
        vec![
            MenuEntry::item("settings", "Settings", "settings"),
            MenuEntry::separator(),
            MenuEntry::danger("quit", "Quit Arcbar", "quit"),
        ],
    );
}

/// Async on purpose: creating a window (Settings) from a synchronous command
/// deadlocks WebView2 on Windows and leaves a blank white window.
#[tauri::command]
async fn menu_action(app: AppHandle, id: String) {
    if let Some(w) = app.get_webview_window("menu") {
        let _ = w.hide();
    }
    match id.as_str() {
        "settings" => open_settings(&app),
        "quit" => app.exit(0),
        id if id.starts_with("app:") => on_app_menu(&app, id),
        _ => {} // "dismiss"
    }
}

/// The menu is a small frosted webview (styled like Settings), made once at
/// startup and hidden; it hides itself again as soon as it loses focus.
fn create_popup_menu(app: &AppHandle) -> tauri::Result<()> {
    let w = WebviewWindowBuilder::new(app, "menu", WebviewUrl::App("index.html".into()))
        .additional_browser_args(BROWSER_ARGS)
        .title("Arcbar menu")
        .inner_size(220.0, 100.0)
        .visible(false)
        .decorations(false)
        .transparent(true)
        .shadow(true) // Windows 11: rounded corners + soft shadow
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .focused(false)
        .theme(Some(Theme::Dark))
        .effects(EffectsBuilder::new().effect(Effect::Acrylic).build())
        .disable_drag_drop_handler()
        .build()?;
    let handle = w.clone();
    w.on_window_event(move |e| {
        if let WindowEvent::Focused(false) = e {
            let _ = handle.hide();
        }
    });
    Ok(())
}

/// Where the menu was opened from (physical px).
static MENU_ANCHOR: std::sync::Mutex<(f64, f64)> = std::sync::Mutex::new((0.0, 0.0));

/// Send the items to the menu page; it renders them, measures itself and
/// calls `fit_menu`, which sizes, places and shows the window.
fn open_popup_menu(app: &AppHandle, items: Vec<MenuEntry>) {
    let Ok(cursor) = app.cursor_position() else { return };
    *MENU_ANCHOR.lock().unwrap() = (cursor.x, cursor.y);
    let _ = app.emit_to("menu", "menu-opened", items);
}

#[tauri::command]
async fn fit_menu(app: AppHandle, width: f64, height: f64) {
    let Some(w) = app.get_webview_window("menu") else { return };
    let anchor = *MENU_ANCHOR.lock().unwrap();
    place_popup(&app, &w, anchor, width.clamp(120.0, 360.0), height.clamp(40.0, 480.0));
    show_popup(&w);
}

/// Size a popup (logical px) and put it next to `anchor` (physical px), kept
/// on screen. Opened from the bar, it sits fully outside the bar — just above
/// it when docked at the bottom, just below it when docked at the top — so the
/// two never overlap. From anywhere else it opens at the anchor.
fn popup_origin(app: &AppHandle, w: &WebviewWindow, anchor: (f64, f64), width: f64, height: f64) -> (i32, i32) {
    let scale = w.scale_factor().unwrap_or(1.0);
    let (pw, ph) = (width * scale, height * scale);
    let gap = 6.0 * scale;
    let (ax, ay) = anchor;

    // The bar's rect on screen (physical px), if the anchor is on it.
    let bar = app.get_webview_window("bar").and_then(|b| {
        let (p, s) = (b.outer_position().ok()?, b.outer_size().ok()?);
        let (l, t) = (p.x as f64, p.y as f64);
        let (r, btm) = (l + s.width as f64, t + s.height as f64);
        (ax >= l && ax <= r && ay >= t && ay <= btm).then_some((t, btm))
    });

    let (mut x, mut y) = (ax - pw / 2.0, ay + gap);
    if let Ok(Some(m)) = app.monitor_from_point(ax, ay) {
        let (pos, size) = (m.position(), m.size());
        let (left, top) = (pos.x as f64, pos.y as f64);
        let (right, bottom) = (left + size.width as f64, top + size.height as f64);
        let lower_half = ay > top + size.height as f64 / 2.0;
        y = match (bar, lower_half) {
            (Some((bar_top, _)), true) => bar_top - ph - gap,
            (Some((_, bar_bottom)), false) => bar_bottom + gap,
            (None, true) => ay - ph - gap,
            (None, false) => ay + gap,
        };
        x = x.min(right - pw - gap).max(left + gap);
        y = y.min(bottom - ph - gap).max(top + gap);
    }
    (x.round() as i32, y.round() as i32)
}

fn place_popup(app: &AppHandle, w: &WebviewWindow, anchor: (f64, f64), width: f64, height: f64) {
    let (x, y) = popup_origin(app, w, anchor, width, height);
    let _ = w.set_size(tauri::LogicalSize::new(width, height));
    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
}

/// Show a popup above everything, the bar included. Both are "always on top",
/// and among topmost windows the one raised last wins — the bar re-raises
/// itself whenever it repositions, so the popup must be raised explicitly.
fn show_popup(w: &WebviewWindow) {
    let _ = w.show();
    appbar::raise_topmost(w);
    let _ = w.set_focus();
}

// ------------------------------------------------------------- window previews

#[tauri::command]
async fn preview_open(app: AppHandle, windows: Vec<isize>, path: String) {
    preview::open(&app, windows, path);
}

#[tauri::command]
async fn preview_fit(
    app: AppHandle,
    seq: u64,
    width: f64,
    height: f64,
    thumbs: Vec<preview::ThumbRect>,
    animate: bool,
    dir: i8,
) {
    preview::fit(&app, seq, width, height, thumbs, animate, dir);
}

#[tauri::command]
fn preview_leave(app: AppHandle) {
    preview::leave(&app);
}

#[tauri::command]
fn preview_pointer(app: AppHandle, inside: bool) {
    preview::pointer(&app, inside);
}

#[tauri::command]
fn preview_hide(app: AppHandle) {
    preview::hide(&app, false);
}

/// Clicked a window's picture: close the preview and bring that window up.
#[tauri::command]
fn preview_activate(app: AppHandle, hwnd: isize) {
    preview::hide(&app, false);
    apps::activate(hwnd);
}

#[tauri::command]
fn preview_close_window(hwnd: isize) {
    apps::close_windows(&[hwnd]);
}

// ------------------------------------------------------------- flyouts

/// Flyouts are the popups opened from a bar button (app tray, Today panel):
/// a frosted window made once at startup and hidden; the page measures its
/// content and calls `fit_*`, which sizes, places and shows it; it hides when
/// it loses focus.
///
/// Per flyout: where it was opened from (physical px), and when and where the
/// pointer was when it last lost focus — a click on its own button while it
/// is open first takes focus from it (closing it), so that same click must not
/// reopen it. A click anywhere else (another panel's button) must not block a
/// quick switch back, hence the position.
type Closed = Option<(std::time::Instant, (f64, f64))>;
static FLYOUTS: std::sync::Mutex<Vec<(&'static str, (f64, f64), Closed)>> = std::sync::Mutex::new(Vec::new());
const FLYOUT_LABELS: [&str; 2] = ["today", "quick"];

fn flyout_state<R>(label: &'static str, f: impl FnOnce(&mut (f64, f64), &mut Closed) -> R) -> R {
    let mut all = FLYOUTS.lock().unwrap();
    if !all.iter().any(|e| e.0 == label) {
        all.push((label, (0.0, 0.0), None));
    }
    let e = all.iter_mut().find(|e| e.0 == label).unwrap();
    f(&mut e.1, &mut e.2)
}

fn create_flyout(app: &AppHandle, label: &'static str, title: &str) -> tauri::Result<()> {
    let w = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .additional_browser_args(BROWSER_ARGS)
        .title(title)
        .inner_size(200.0, 60.0)
        .visible(false)
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .focused(false)
        .theme(Some(Theme::Dark))
        .effects(EffectsBuilder::new().effect(Effect::Acrylic).build())
        .disable_drag_drop_handler()
        .build()?;
    let handle = w.clone();
    w.on_window_event(move |e| {
        if let WindowEvent::Focused(false) = e {
            if handle.is_visible().unwrap_or(false) {
                let at = handle.cursor_position().map(|c| (c.x, c.y)).unwrap_or((f64::NAN, f64::NAN));
                flyout_state(label, |_, closed| *closed = Some((std::time::Instant::now(), at)));
            }
            let _ = handle.hide();
        }
    });
    Ok(())
}

/// Bar button: open the flyout (it shows itself once measured), or close it.
fn toggle_flyout(app: &AppHandle, label: &'static str, opened_event: &str) {
    let Some(w) = app.get_webview_window(label) else { return };
    if w.is_visible().unwrap_or(false) {
        let _ = w.hide();
        return;
    }
    let Ok(cursor) = app.cursor_position() else { return };
    // Closed by this very click (it pressed this button while the flyout was open)?
    let just_closed = flyout_state(label, |_, closed| {
        closed.take().is_some_and(|(t, (x, y))| {
            t.elapsed() < std::time::Duration::from_millis(400)
                && (x - cursor.x).abs() < 16.0
                && (y - cursor.y).abs() < 16.0
        })
    });
    if just_closed {
        return;
    }
    // Switching panels: put the other one away now rather than when focus moves.
    for other in FLYOUT_LABELS.iter().filter(|&&l| l != label) {
        if let Some(o) = app.get_webview_window(other) {
            if o.is_visible().unwrap_or(false) {
                let _ = o.hide();
            }
        }
    }
    flyout_state(label, |anchor, _| *anchor = (cursor.x, cursor.y));
    *OPENING.lock().unwrap() = Some(label);
    let _ = app.emit_to(label, opened_event, ());
}

/// The flyout most recently asked to open. A page shows itself only after it
/// has measured; if another button was clicked in the meantime, that late
/// show must not pop the old panel up over the new one.
static OPENING: std::sync::Mutex<Option<&'static str>> = std::sync::Mutex::new(None);

fn fit_flyout(app: &AppHandle, label: &'static str, width: f64, height: f64, show: bool) {
    let Some(w) = app.get_webview_window(label) else { return };
    let anchor = flyout_state(label, |anchor, _| *anchor);
    place_popup(app, &w, anchor, width.clamp(48.0, 520.0), height.clamp(40.0, 720.0));
    if show && *OPENING.lock().unwrap() == Some(label) {
        show_popup(&w);
    }
}

// ------------------------------------------------------------- Today panel

#[tauri::command]
async fn toggle_today(app: AppHandle) {
    toggle_flyout(&app, "today", "today-opened");
}

#[tauri::command]
async fn fit_today(app: AppHandle, width: f64, height: f64, show: bool) {
    fit_flyout(&app, "today", width, height, show);
}

#[tauri::command]
async fn get_notes() -> Vec<notifications::Note> {
    tauri::async_runtime::spawn_blocking(|| notifications::recent(40)).await.unwrap_or_default()
}

/// Clicked a notification: close the panel and bring up its app.
#[tauri::command]
async fn open_note(app: AppHandle, aumid: String) {
    if let Some(w) = app.get_webview_window("today") {
        let _ = w.hide();
    }
    let own = appbar::bar_hwnd();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        notifications::open_app(&aumid, &apps::windows_with_aumid(own));
    })
    .await;
}

/// Windows' own panels: "notifications" (Win+N: notification centre and
/// calendar) or "quick" (Win+A: Wi-Fi, volume, brightness…).
#[tauri::command]
async fn system_panel(app: AppHandle, kind: String) {
    for label in ["today", "quick"] {
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.hide();
        }
    }
    apps::press_win(if kind == "quick" { 0x41 } else { 0x4E });
}

// ------------------------------------------------------------- Quick panel

#[tauri::command]
async fn toggle_quick(app: AppHandle) {
    toggle_flyout(&app, "quick", "quick-opened");
}

#[tauri::command]
async fn fit_quick(app: AppHandle, width: f64, height: f64, show: bool) {
    fit_flyout(&app, "quick", width, height, show);
}

#[tauri::command]
async fn quick_state() -> quick::State {
    tauri::async_runtime::spawn_blocking(quick::state).await.unwrap_or_default()
}

#[tauri::command]
async fn set_volume(level: f32) {
    let _ = tauri::async_runtime::spawn_blocking(move || quick::set_volume(level)).await;
}

#[tauri::command]
async fn set_mute(muted: bool) {
    let _ = tauri::async_runtime::spawn_blocking(move || quick::set_mute(muted)).await;
}

/// Sound page: output devices, the default one first.
#[tauri::command]
async fn sound_outputs() -> Vec<sound::Output> {
    tauri::async_runtime::spawn_blocking(sound::outputs).await.unwrap_or_default()
}

#[tauri::command]
async fn set_sound_output(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || sound::set_output(&id)).await.map_err(|e| e.to_string())?
}

/// Sound page: each app's volume on the default output.
#[tauri::command]
async fn sound_mixer() -> Vec<sound::AppVolume> {
    tauri::async_runtime::spawn_blocking(sound::mixer).await.unwrap_or_default()
}

#[tauri::command]
async fn set_app_volume(key: String, level: f32) {
    let _ = tauri::async_runtime::spawn_blocking(move || sound::set_app_volume(&key, level)).await;
}

#[tauri::command]
async fn set_app_mute(key: String, muted: bool) {
    let _ = tauri::async_runtime::spawn_blocking(move || sound::set_app_mute(&key, muted)).await;
}

#[tauri::command]
async fn set_brightness(level: u8) {
    let _ = tauri::async_runtime::spawn_blocking(move || quick::set_brightness(level)).await;
}

#[tauri::command]
async fn set_radio(kind: String, on: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || quick::set_radio(&kind, on)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn bt_devices() -> Vec<bluetooth::Device> {
    tauri::async_runtime::spawn_blocking(bluetooth::devices).await.unwrap_or_default()
}

/// Connect or disconnect a Bluetooth audio device; false if no driver took it.
#[tauri::command]
async fn bt_connect(id: String, on: bool) -> bool {
    tauri::async_runtime::spawn_blocking(move || bluetooth::set_connected(&id, on)).await.unwrap_or(false)
}

/// Open a Windows Settings page (`ms-settings:…`) or Win+P (`project`), and
/// close the panel.
#[tauri::command]
async fn open_system(app: AppHandle, target: String) {
    if let Some(w) = app.get_webview_window("quick") {
        let _ = w.hide();
    }
    match target.as_str() {
        "project" => apps::press_win(0x50),
        t if t.starts_with("ms-settings:") => apps::launch(t),
        _ => {}
    }
}

#[tauri::command]
async fn get_tray_apps() -> Vec<tray::TrayApp> {
    tauri::async_runtime::spawn_blocking(tray::list).await.unwrap_or_default()
}

#[tauri::command]
/// Clicked a background app in the Quick panel: close the panel, open the app.
async fn tray_open(app: AppHandle, path: String) {
    if let Some(w) = app.get_webview_window("quick") {
        let _ = w.hide();
    }
    let _ = tauri::async_runtime::spawn_blocking(move || tray::open(&path)).await;
}

#[tauri::command]
async fn tray_quit(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || tray::quit(&path)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
fn close_panel(app: AppHandle, label: String) {
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.close();
    }
}

#[tauri::command]
fn minimize_panel(app: AppHandle, label: String) {
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.minimize();
    }
}

/// Title of the Settings window. It's a normal app window, so the bar lists
/// it (apps.rs lets this one Arcbar window through).
pub(crate) const SETTINGS_TITLE: &str = "Arcbar Settings";

/// Settings is a normal app window: it stays open until you close it, goes
/// behind other windows like any app, and shows on the taskbar. Opening it
/// again brings the existing window forward (restored if minimized).
fn open_settings(app: &AppHandle) {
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
fn settings_ready(app: AppHandle) {
    reveal_settings(&app);
}

#[tauri::command]
async fn open_settings_window(app: AppHandle) {
    open_settings(&app);
}

// ------------------------------------------------------------- appearance & dock

#[tauri::command]
fn get_appearance(app: AppHandle) -> settings::Appearance {
    settings::load(&app).appearance
}

#[tauri::command]
fn set_appearance(app: AppHandle, patch: settings::AppearancePatch) -> Result<(), String> {
    let appearance = settings::update(&app, |s| {
        patch.apply(&mut s.appearance);
        s.appearance.clone()
    })?;
    let _ = app.emit("appearance-changed", appearance);
    Ok(())
}

#[derive(serde::Serialize)]
struct Dock {
    edge: Edge,
    hide_taskbar: bool,
}

#[tauri::command]
fn get_dock() -> Dock {
    Dock { edge: appbar::current_edge(), hide_taskbar: taskbar::is_hidden() }
}

#[tauri::command]
async fn set_hide_taskbar(app: AppHandle, hide: bool) -> Result<(), String> {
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

// ------------------------------------------------------------- widgets

/// Dragging an end of the bar: move it live; `save` on release.
#[tauri::command]
fn set_side_gap(app: AppHandle, gap: f64, save: bool) -> Result<(), String> {
    appbar::set_side_gap(gap);
    if save {
        settings::update(&app, |s| s.side_gap = appbar::clamp_side_gap(gap))?;
    }
    Ok(())
}

#[tauri::command]
fn get_side_gap(app: AppHandle) -> f64 {
    settings::load(&app).side_gap
}

#[tauri::command]
fn get_widgets(app: AppHandle) -> Vec<settings::WidgetPlace> {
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
fn add_widget(app: AppHandle, kind: String) -> Result<(), String> {
    if !settings::WIDGET_KINDS.contains(&kind.as_str()) && !settings::is_builtin(&kind) {
        return Err(format!("Unknown widget: {kind}"));
    }
    save_widgets(&app, |s| settings::add_widget(s, &kind))
}

#[tauri::command]
fn remove_widget(app: AppHandle, kind: String) -> Result<(), String> {
    save_widgets(&app, |s| settings::remove_widget(s, &kind))
}

#[tauri::command]
fn move_widget(app: AppHandle, kind: String, zone: String, before: Option<String>) -> Result<(), String> {
    if !settings::ZONES.contains(&zone.as_str()) {
        return Err(format!("Unknown place on the bar: {zone}"));
    }
    save_widgets(&app, |s| settings::move_widget(&mut s.widgets, &kind, &zone, before.as_deref()))
}

#[tauri::command]
fn sys_stats() -> sysinfo::Stats {
    sysinfo::stats()
}

#[tauri::command]
fn net_speed() -> sysinfo::NetSpeed {
    sysinfo::net_speed()
}

/// System stats widget: click opens Task Manager.
#[tauri::command]
fn open_task_manager() {
    apps::launch("taskmgr.exe");
}

#[tauri::command]
async fn spotify_state() -> media::NowPlaying {
    tauri::async_runtime::spawn_blocking(media::spotify).await.unwrap_or_default()
}

#[tauri::command]
async fn spotify_control(action: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || media::control(&action)).await.map_err(|e| e.to_string())?
}

/// Bring Spotify up (or start it): its `spotify:` link does both.
#[tauri::command]
fn open_spotify() {
    apps::launch("spotify:");
}

fn restore_desktop() {
    appbar::unregister();
    // The recovery process restores the taskbar when this process closes its pipe.
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_edge,
            set_edge,
            get_battery,
            taskbar_items,
            get_icon,
            activate_app,
            launch_app,
            place_pin,
            set_row,
            settings_ready,
            app_menu,
            open_start,
            show_menu,
            menu_action,
            fit_menu,
            preview_open,
            preview_fit,
            preview_leave,
            preview_pointer,
            preview_hide,
            preview_activate,
            preview_close_window,
            toggle_today,
            toggle_quick,
            fit_quick,
            quick_state,
            set_volume,
            set_mute,
            set_brightness,
            sound_outputs,
            set_sound_output,
            sound_mixer,
            set_app_volume,
            set_app_mute,
            set_radio,
            bt_devices,
            bt_connect,
            open_system,
            fit_today,
            get_notes,
            open_note,
            system_panel,
            get_tray_apps,
            tray_open,
            tray_quit,
            close_panel,
            minimize_panel,
            open_settings_window,
            get_appearance,
            set_appearance,
            get_dock,
            set_hide_taskbar,
            get_widgets,
            set_side_gap,
            get_side_gap,
            add_widget,
            remove_widget,
            move_widget,
            spotify_state,
            spotify_control,
            sys_stats,
            net_speed,
            open_task_manager,
            open_spotify,
            wallpaper::wallpaper_info,
            wallpaper::wallpaper_image
        ])
        .setup(|app| {
            apps::install_foreground_hook(); // for the Start button toggle
            let cfg = settings::load(app.handle());

            // Hide the native taskbar first, so our bar takes its edge.
            if cfg.hide_taskbar && let Err(error) = taskbar::hide() {
                eprintln!("[arcbar] {error}");
            }

            let bar = app.get_webview_window("bar").expect("bar window missing");
            appbar::set_side_gap(cfg.side_gap);
            appbar::register(&bar, cfg.edge)?;
            // Anything that asks the bar to close (Windows shutting down, a
            // polite `taskkill`) quits Arcbar properly, so the Windows taskbar
            // and the screen space always come back.
            let handle = app.handle().clone();
            bar.on_window_event(move |e| {
                if let WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    handle.exit(0);
                }
            });
            if let Some(h) = appbar::bar_hwnd() {
                shellhook::install(app.handle(), h); // live window / attention events
            }
            notifications::start(app.handle()); // toasts and badges → red dot on the app
            discord::start(); // Discord's unread mentions → red count on its icon
            bar.show()?;

            create_popup_menu(app.handle())?;
            create_flyout(app.handle(), "today", "Arcbar today")?;
            create_flyout(app.handle(), "quick", "Arcbar quick settings")?;
            preview::create(app.handle())?;

            // Pin / unpin / close on app tiles still use the native context menu.
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Arcbar")
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left | MouseButton::Right,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        open_bar_menu(tray.app_handle());
                    }
                })
                .build(app)?;

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, event| {
            // Give the screen space and the Windows taskbar back.
            if let RunEvent::Exit = event {
                restore_desktop();
            }
        });
}

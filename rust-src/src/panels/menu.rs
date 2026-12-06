use super::{settings::open_settings, window::{BROWSER_ARGS, place_popup, show_popup}};
use crate::{apps, settings};
use tauri::{
    window::{Effect, EffectsBuilder},
    AppHandle, Emitter, Manager, Theme, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

/// What a right-click on an app tile acts on.
struct AppTarget {
    path: String,
    windows: Vec<isize>,
}
static APP_TARGET: std::sync::Mutex<Option<AppTarget>> = std::sync::Mutex::new(None);

/// Right-click on an app: Pin/Unpin, New window, Close — in the same frosted
/// popup as the bar menu.
#[tauri::command]
pub(crate) fn app_menu(app: AppHandle, path: String, windows: Vec<isize>, pinned: bool, pinnable: bool) {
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
pub(crate) fn show_menu(app: AppHandle) {
    open_bar_menu(&app);
}

pub(crate) fn open_bar_menu(app: &AppHandle) {
    open_popup_menu(
        app,
        vec![
            MenuEntry::item("settings", "Settings", "settings"),
            MenuEntry::item("taskmgr", "Task Manager", "taskmgr"),
            MenuEntry::separator(),
            MenuEntry::danger("quit", "Quit Arcbar", "quit"),
        ],
    );
}

/// Async on purpose: creating a window (Settings) from a synchronous command
/// deadlocks WebView2 on Windows and leaves a blank white window.
#[tauri::command]
pub(crate) async fn menu_action(app: AppHandle, id: String) {
    if let Some(w) = app.get_webview_window("menu") {
        let _ = w.hide();
    }
    match id.as_str() {
        "settings" => open_settings(&app),
        "taskmgr" => crate::system::open_task_manager(),
        "quit" => app.exit(0),
        id if id.starts_with("app:") => on_app_menu(&app, id),
        _ => {} // "dismiss"
    }
}

/// The menu is a small frosted webview (styled like Settings), made once at
/// startup and hidden; it hides itself again as soon as it loses focus.
pub(crate) fn create_popup_menu(app: &AppHandle) -> tauri::Result<()> {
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
pub(crate) async fn fit_menu(app: AppHandle, width: f64, height: f64) {
    let Some(w) = app.get_webview_window("menu") else { return };
    let anchor = *MENU_ANCHOR.lock().unwrap();
    place_popup(&app, &w, anchor, width.clamp(120.0, 360.0), height.clamp(40.0, 480.0));
    show_popup(&w);
}

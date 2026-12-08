//! The window Arcbar's notification toasts show in (tauri-src/panels/toasts).
//!
//! One see-through window, built hidden after start-up (popup.rs); each toast
//! is a card of glass the page draws. Toasts arrive as
//! "toast" events (notifications.rs); the page stacks them, measures itself
//! and calls `fit_toasts`, which sizes the window and puts it at the bar's
//! right end, just off the bar. It never takes focus: what you're typing
//! keeps going while a toast shows. With nothing left to show it hides.

use super::{notifications, window::BROWSER_ARGS};
use crate::{apps, bar::appbar};
use tauri::{window::Color, AppHandle, Manager, Theme, WebviewUrl, WebviewWindowBuilder};
use windows::Win32::{
    Foundation::HWND,
    UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE},
};

pub(super) const STACK_SIZE: usize = 3;

pub(crate) fn create(app: &AppHandle) -> tauri::Result<()> {
    WebviewWindowBuilder::new(app, "toasts", WebviewUrl::App("index.html".into()))
        .additional_browser_args(BROWSER_ARGS)
        .title("Arcbar notifications")
        .inner_size(360.0, 80.0)
        .visible(false)
        .decorations(false)
        .transparent(true)
        // The page draws each card's glass and shadow, and animates them.
        .background_color(Color(0, 0, 0, 0))
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .focused(false)
        .focusable(false)
        .theme(Some(Theme::Dark))
        .disable_drag_drop_handler()
        .build()?;
    Ok(())
}

/// Size the window to the stack (logical px) and show it at the bar's right
/// end, outside the bar; `height` 0 hides it.
#[tauri::command]
pub(crate) fn fit_toasts(app: AppHandle, width: f64, height: f64) {
    let Some(w) = app.get_webview_window("toasts") else { return };
    let Ok(raw) = w.hwnd() else { return };
    let hwnd = HWND(raw.0 as _);
    if height <= 0.0 {
        unsafe {
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
        return;
    }
    let scale = w.scale_factor().unwrap_or(1.0);
    let (pw, ph) = (width * scale, height * scale);
    // The page keeps room for the cards' shadows around the stack, so the
    // window can sit right against the bar.
    let gap = 0.0;
    let Some(bar) = app.get_webview_window("bar") else { return };
    let (Ok(pos), Ok(size)) = (bar.outer_position(), bar.outer_size()) else { return };
    let (left, top) = (pos.x as f64, pos.y as f64);
    let (right, bottom) = (left + size.width as f64, top + size.height as f64);
    let x = (right - pw - gap).max(left);
    let y = match appbar::current_edge() {
        appbar::Edge::Top => bottom + gap,
        appbar::Edge::Bottom => top - ph - gap,
    };
    let _ = w.set_size(tauri::LogicalSize::new(width, height));
    let _ = w.set_position(tauri::PhysicalPosition::new(x.round() as i32, y.round() as i32));
    unsafe {
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    }
    appbar::raise_topmost(&w);
}

/// Clicked a toast: bring up the app it came from.
#[tauri::command]
pub(crate) async fn open_toast(aumid: String) {
    let own = appbar::bar_hwnd();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        notifications::open_app(&aumid, &apps::windows_with_aumid(own));
    })
    .await;
}

/// Settings › Notifications: Arcbar's toasts (Windows' banners off) or
/// Windows' own.
#[tauri::command]
pub(crate) async fn set_own_toasts(app: AppHandle, on: bool) -> Result<(), String> {
    let result = tauri::async_runtime::spawn_blocking(move || crate::system::banners::set_enabled(on))
        .await
        .map_err(|e| e.to_string())?;
    // Save what's actually in effect, even if restoring some apps failed.
    let saved = crate::settings::update(&app, |s| {
        s.appearance.own_toasts = crate::system::banners::is_on();
        s.appearance.clone()
    })?;
    let _ = tauri::Emitter::emit(&app, "appearance-changed", saved);
    result
}

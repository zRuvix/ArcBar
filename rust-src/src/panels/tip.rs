//! The window the bar's tooltips show in (tauri-src/panels/tip, and
//! shared/tooltip.ts in "window" mode).
//!
//! The bar is a thin strip with no room to draw a tooltip in, so its tips
//! open here: a small see-through window just outside the bar, centred on the
//! item under the pointer. It never takes focus and lets every click through.
//! Built hidden with the other panels after start-up (popup.rs).

use super::{popup, window::BROWSER_ARGS};
use crate::bar::appbar;
use serde::Serialize;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use tauri::{window::Color, AppHandle, Manager, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::Win32::{
    Foundation::HWND,
    UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE},
};

/// Gap between the bar and the tip, in logical px.
const GAP: f64 = 2.0;

/// The latest tip asked for. A hide, or a newer tip, makes a late `fit_tip`
/// for an older one do nothing.
static SEQ: AtomicU64 = AtomicU64::new(0);
/// Where the item under the pointer is, on screen (physical px): left, right.
static ANCHOR: Mutex<(f64, f64)> = Mutex::new((0.0, 0.0));

#[derive(Serialize, Clone)]
struct TipShow {
    seq: u64,
    text: String,
}

pub(crate) fn create(app: &AppHandle) -> tauri::Result<()> {
    let w = WebviewWindowBuilder::new(app, "tip", WebviewUrl::App("index.html".into()))
        .additional_browser_args(BROWSER_ARGS)
        .title("Arcbar tooltip")
        .inner_size(120.0, 40.0)
        .visible(false)
        .decorations(false)
        .transparent(true)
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
    // Clicks and the pointer go straight through to what's under it.
    let _ = w.set_ignore_cursor_events(true);
    Ok(())
}

fn hwnd(w: &WebviewWindow) -> Option<HWND> {
    w.hwnd().ok().map(|raw| HWND(raw.0 as _))
}

/// The pointer rests on a bar item with a tip: show `text` for it. The item's
/// edges are in physical px within the calling window.
#[tauri::command]
pub(crate) fn show_tip(app: AppHandle, window: WebviewWindow, text: String, left: f64, top: f64, right: f64, bottom: f64) {
    let _ = (top, bottom); // the tip sits off the bar, whatever the item's height
    let Ok(origin) = window.inner_position() else { return };
    *ANCHOR.lock().unwrap() = (origin.x as f64 + left, origin.x as f64 + right);
    let seq = SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    popup::send(&app, "tip", "tip-show", TipShow { seq, text });
}

/// The page has drawn tip `seq` and measured it (logical px, its shadow's
/// room included): place the window and show it. Returns whether it showed.
#[tauri::command]
pub(crate) fn fit_tip(app: AppHandle, seq: u64, width: f64, height: f64) -> bool {
    if seq != SEQ.load(Ordering::SeqCst) {
        return false;
    }
    let (Some(w), Some(bar)) = (app.get_webview_window("tip"), app.get_webview_window("bar")) else { return false };
    let (Ok(pos), Ok(size)) = (bar.outer_position(), bar.outer_size()) else { return false };
    let scale = w.scale_factor().unwrap_or(1.0);
    let (pw, ph) = (width * scale, height * scale);
    let (left, top) = (pos.x as f64, pos.y as f64);
    let (right, bottom) = (left + size.width as f64, top + size.height as f64);
    let (a_left, a_right) = *ANCHOR.lock().unwrap();
    let x = ((a_left + a_right) / 2.0 - pw / 2.0).clamp(left, (right - pw).max(left));
    let gap = GAP * scale;
    let y = match appbar::current_edge() {
        appbar::Edge::Top => bottom + gap,
        appbar::Edge::Bottom => top - ph - gap,
    };
    let _ = w.set_size(tauri::LogicalSize::new(width, height));
    let _ = w.set_position(tauri::PhysicalPosition::new(x.round() as i32, y.round() as i32));
    let Some(h) = hwnd(&w) else { return false };
    unsafe {
        let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
    }
    appbar::raise_topmost(&w);
    true
}

/// The pointer left the item (or pressed it): put the tip away.
#[tauri::command]
pub(crate) fn hide_tip(app: AppHandle) {
    SEQ.fetch_add(1, Ordering::SeqCst);
    popup::cancel("tip");
    let Some(w) = app.get_webview_window("tip") else { return };
    let _ = tauri::Emitter::emit_to(&app, "tip", "tip-hide", ());
    if let Some(h) = hwnd(&w) {
        unsafe {
            let _ = ShowWindow(h, SW_HIDE);
        }
    }
}

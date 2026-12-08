use crate::{apps, bar::appbar};
use tauri::{AppHandle, Manager, WebviewWindow};

/// WebView2 arguments for every Arcbar window (the bar's are in
/// tauri.conf.json and must match exactly — WebView2 only lets windows share
/// one engine when they start it the same way).
///
/// By default each window gets its own renderer process (~120 MB each). All
/// our windows are the same site, so `--process-per-site` (and a limit of one
/// renderer) runs them all in a single process. The first flag repeats
/// Tauri's defaults, which custom arguments replace.
pub(crate) const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --process-per-site --renderer-process-limit=1";

/// Size a popup (logical px) and put it next to `anchor` (physical px), kept
/// on screen. Opened from the bar, it sits fully outside the bar — just above
/// it when docked at the bottom, just below it when docked at the top — so the
/// two never overlap. From anywhere else it opens at the anchor.
pub(crate) fn popup_origin(app: &AppHandle, w: &WebviewWindow, anchor: (f64, f64), width: f64, height: f64) -> (i32, i32) {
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

pub(crate) fn place_popup(app: &AppHandle, w: &WebviewWindow, anchor: (f64, f64), width: f64, height: f64) {
    let (x, y) = popup_origin(app, w, anchor, width, height);
    let _ = w.set_size(tauri::LogicalSize::new(width, height));
    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
}

/// Show a popup above everything, the bar included. Both are "always on top",
/// and among topmost windows the one raised last wins — the bar re-raises
/// itself whenever it repositions, so the popup must be raised explicitly.
pub(crate) fn show_popup(w: &WebviewWindow) {
    let _ = w.show();
    appbar::raise_topmost(w);
    let _ = w.set_focus();
}

#[tauri::command]
pub(crate) fn close_panel(app: AppHandle, label: String) {
    // Settings stays loaded: closing hides it, so it reopens instantly.
    if label == "settings" {
        return super::settings::hide_settings(&app);
    }
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.close();
    }
}

#[tauri::command]
pub(crate) fn minimize_panel(app: AppHandle, label: String) {
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.minimize();
    }
}

/// Windows' own panels: "notifications" (Win+N: notification centre and
/// calendar) or "quick" (Win+A: Wi-Fi, volume, brightness…).
#[tauri::command]
pub(crate) async fn system_panel(app: AppHandle, kind: String) {
    for label in ["today", "quick"] {
        super::flyout::dismiss_flyout(&app, label);
    }
    apps::press_win(if kind == "quick" { 0x41 } else { 0x4E });
}

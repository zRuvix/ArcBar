use super::{popup, window::{BROWSER_ARGS, place_popup, show_popup}};
use tauri::{
    window::{Color, Effect, EffectsBuilder},
    AppHandle, Manager, Theme, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

/// Flyouts are the popups opened from a bar button (app tray, Today panel).
/// The window is created on first use and the page measures its
/// content and calls `fit_*`, which sizes, places and shows it; it hides when
/// it loses focus.
///
/// Per flyout: where it was opened from (physical px), and when and where the
/// pointer was when it last lost focus — a click on its own button while it
/// is open first takes focus from it (closing it), so that same click must not
/// reopen it. A click anywhere else (another panel's button) must not block a
/// quick switch back, hence the position.
type Closed = Option<(std::time::Instant, (f64, f64))>;
#[derive(Default)]
struct FlyoutState {
    anchor: (f64, f64),
    closed: Closed,
    selection: Option<&'static str>,
}

static FLYOUTS: std::sync::Mutex<Vec<(&'static str, FlyoutState)>> = std::sync::Mutex::new(Vec::new());
const FLYOUT_LABELS: [&str; 4] = ["today", "quick", "spotify", "ai-limits"];
/// Widget panels scale with the bar (Settings › Dock › Size): a smaller bar
/// opens smaller panels, drawn the same, just zoomed like the bar's page.
pub(crate) const SCALED_PANELS: [&str; 2] = ["spotify", "ai-limits"];

/// How much a flyout is zoomed: the bar's zoom for widget panels, else none.
pub(crate) fn panel_zoom(label: &str) -> f64 {
    if SCALED_PANELS.contains(&label) {
        crate::bar::appbar::bar_zoom(crate::bar::appbar::bar_size())
    } else {
        1.0
    }
}

fn flyout_state<R>(label: &'static str, f: impl FnOnce(&mut FlyoutState) -> R) -> R {
    let mut all = FLYOUTS.lock().unwrap();
    if !all.iter().any(|e| e.0 == label) {
        all.push((label, FlyoutState::default()));
    }
    let e = all.iter_mut().find(|e| e.0 == label).unwrap();
    f(&mut e.1)
}

pub(crate) fn create_flyout(app: &AppHandle, label: &'static str, title: &str) -> tauri::Result<()> {
    let widget = matches!(label, "spotify" | "ai-limits");
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .additional_browser_args(BROWSER_ARGS)
        .title(title)
        .inner_size(200.0, 60.0)
        .visible(false)
        .decorations(false)
        .transparent(true)
        .shadow(!widget)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .focused(false)
        .theme(Some(Theme::Dark))
        .disable_drag_drop_handler();
    let w = if widget {
        // Let CSS paint the rounded surface over transparent window corners.
        builder.background_color(Color(0, 0, 0, 0))
    } else {
        builder.effects(EffectsBuilder::new().effect(Effect::Acrylic).build())
    }.build()?;
    if SCALED_PANELS.contains(&label) {
        let _ = w.set_zoom(panel_zoom(label));
    }
    let handle = w.clone();
    w.on_window_event(move |e| {
        if let WindowEvent::Focused(false) = e {
            if handle.is_visible().unwrap_or(false) {
                let at = handle.cursor_position().map(|c| (c.x, c.y)).unwrap_or((f64::NAN, f64::NAN));
                flyout_state(label, |state| state.closed = Some((std::time::Instant::now(), at)));
            }
            let _ = handle.hide();
        }
    });
    Ok(())
}

/// Bar button: open the flyout (it shows itself once measured), or close it.
pub(crate) fn toggle_flyout(app: &AppHandle, label: &'static str, opened_event: &'static str) {
    toggle_flyout_selection(app, label, opened_event, None);
}

pub(crate) fn toggle_flyout_selection(
    app: &AppHandle,
    label: &'static str,
    opened_event: &'static str,
    selection: Option<&'static str>,
) {
    let same_selection = flyout_state(label, |state| state.selection == selection);
    let opening = *OPENING.lock().unwrap() == Some(label);
    let visible = app.get_webview_window(label).is_some_and(|w| w.is_visible().unwrap_or(false));
    if same_selection && (opening || visible) {
        dismiss_flyout(app, label);
        return;
    }
    let Ok(cursor) = app.cursor_position() else { return };
    // Closed by this very click (it pressed this button while the flyout was open)?
    let just_closed = flyout_state(label, |state| {
        state.closed.take().is_some_and(|(t, (x, y))| {
            same_selection
                && t.elapsed() < std::time::Duration::from_millis(400)
                && (x - cursor.x).abs() < 16.0
                && (y - cursor.y).abs() < 16.0
        })
    });
    if just_closed {
        return;
    }
    // Switching panels: put the other one away now rather than when focus moves.
    for other in FLYOUT_LABELS.iter().filter(|&&l| l != label) {
        dismiss_flyout(app, other);
    }
    flyout_state(label, |state| {
        state.anchor = (cursor.x, cursor.y);
        state.selection = selection;
    });
    *OPENING.lock().unwrap() = Some(label);
    popup::send(app, label, opened_event, selection);
}

pub(crate) fn dismiss_flyout(app: &AppHandle, label: &str) {
    {
        let mut opening = OPENING.lock().unwrap();
        if *opening == Some(label) {
            *opening = None;
        }
    }
    popup::cancel(label);
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.hide();
    }
}

/// The flyout most recently asked to open. A page shows itself only after it
/// has measured; if another button was clicked in the meantime, that late
/// show must not pop the old panel up over the new one.
static OPENING: std::sync::Mutex<Option<&'static str>> = std::sync::Mutex::new(None);

pub(crate) fn fit_flyout(app: &AppHandle, label: &'static str, width: f64, height: f64, show: bool) {
    let Some(w) = app.get_webview_window(label) else { return };
    let anchor = flyout_state(label, |state| state.anchor);
    // The page measures itself in its own (zoomed) pixels; the window is
    // that size times the zoom, so it fits the scaled panel exactly.
    let zoom = panel_zoom(label);
    place_popup(app, &w, anchor, width.clamp(48.0, 520.0) * zoom, height.clamp(40.0, 720.0) * zoom);
    let should_show = show && {
        let mut opening = OPENING.lock().unwrap();
        if *opening == Some(label) {
            opening.take();
            true
        } else {
            false
        }
    };
    if should_show {
        show_popup(&w);
    }
}

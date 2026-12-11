//! The WebViews for Arcbar's popup panels (menu, Today, Quick, widget panels,
//! toasts). Each is built once, hidden, shortly after the bar opens, and kept
//! for as long as Arcbar runs: opening a panel only shows a page that's
//! already loaded, so it appears at once and its animation runs smoothly.
//! Events sent before a page has loaded wait for it (`popup_ready`).

use super::{flyout, menu, tip, toasts};
use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

/// Wait this long after start-up before building the panels, so the bar's
/// opening animation has the machine to itself.
const PREWARM_DELAY: Duration = Duration::from_millis(2500);
/// And build them one at a time, this far apart.
const PREWARM_GAP: Duration = Duration::from_millis(250);

#[derive(PartialEq)]
enum Phase {
    Absent,
    Loading,
    Ready,
}

struct State {
    phase: Phase,
    pending: VecDeque<(&'static str, serde_json::Value)>,
}

impl State {
    fn defer(
        &mut self,
        queue_size: usize,
        event: &'static str,
        payload: serde_json::Value,
    ) -> bool {
        if self.pending.len() == queue_size {
            self.pending.pop_front();
        }
        self.pending.push_back((event, payload));
        if self.phase == Phase::Absent {
            self.phase = Phase::Loading;
            return true;
        }
        false
    }

    /// Start building it now, if it isn't built or on its way.
    fn warm(&mut self) -> bool {
        if self.phase == Phase::Absent {
            self.phase = Phase::Loading;
            return true;
        }
        false
    }

    /// Its window went away (its WebView crashed, or Arcbar is closing). It's
    /// built again only if something is waiting to show in it.
    fn destroyed(&mut self) -> bool {
        if self.pending.is_empty() {
            self.phase = Phase::Absent;
            return false;
        }
        self.phase = Phase::Loading;
        true
    }
}

struct Popup {
    label: &'static str,
    create: fn(&AppHandle) -> tauri::Result<()>,
    queue_size: usize,
    state: Mutex<State>,
}

static POPUPS: [Popup; 8] = [
    Popup::new("menu", menu::create_popup_menu, 1),
    Popup::new(
        "today",
        |app| flyout::create_flyout(app, "today", "Arcbar today"),
        1,
    ),
    Popup::new(
        "quick",
        |app| flyout::create_flyout(app, "quick", "Arcbar quick settings"),
        1,
    ),
    Popup::new(
        "spotify",
        |app| flyout::create_flyout(app, "spotify", "Arcbar Spotify"),
        1,
    ),
    Popup::new(
        "ai-limits",
        |app| flyout::create_flyout(app, "ai-limits", "Arcbar AI limits"),
        1,
    ),
    Popup::new(
        "cleaner",
        |app| flyout::create_flyout(app, "cleaner", "Arcbar Cleaner"),
        1,
    ),
    Popup::new("toasts", toasts::create, toasts::STACK_SIZE),
    Popup::new("tip", tip::create, 1),
];

impl Popup {
    const fn new(
        label: &'static str,
        create: fn(&AppHandle) -> tauri::Result<()>,
        queue_size: usize,
    ) -> Self {
        Self {
            label,
            create,
            queue_size,
            state: Mutex::new(State {
                phase: Phase::Absent,
                pending: VecDeque::new(),
            }),
        }
    }

    fn start(&'static self, app: &AppHandle) {
        let app = app.clone();
        // Windows WebView2 creation must run off the event loop and sync IPC handlers.
        tauri::async_runtime::spawn_blocking(move || {
            if let Err(error) = (self.create)(&app) {
                let mut state = self.state.lock().unwrap();
                state.phase = Phase::Absent;
                state.pending.clear();
                eprintln!("[arcbar] couldn't open {}: {error}", self.label);
            }
        });
    }

    fn flush(&self, app: &AppHandle, state: &mut State) {
        for (event, payload) in state.pending.drain(..) {
            let _ = app.emit_to(self.label, event, payload);
        }
    }
}

fn popup(label: &str) -> Option<&'static Popup> {
    POPUPS.iter().find(|popup| popup.label == label)
}

/// Keep the most recent open request until the page has subscribed. Toasts
/// queue up to the visible stack size so a burst during startup is preserved.
pub(crate) fn send<T: Serialize + Clone>(
    app: &AppHandle,
    label: &str,
    event: &'static str,
    payload: T,
) {
    let Some(popup) = popup(label) else { return };
    let mut state = popup.state.lock().unwrap();
    if state.phase == Phase::Ready {
        let _ = app.emit_to(label, event, payload);
        return;
    }
    let Ok(payload) = serde_json::to_value(payload) else {
        return;
    };
    let create = state.defer(popup.queue_size, event, payload);
    drop(state);
    if create {
        popup.start(app);
    }
}

pub(crate) fn cancel(label: &str) {
    if let Some(popup) = popup(label) {
        popup.state.lock().unwrap().pending.clear();
    }
}

#[tauri::command]
pub(crate) fn popup_ready(window: WebviewWindow) {
    let Some(popup) = popup(window.label()) else {
        return;
    };
    let mut state = popup.state.lock().unwrap();
    if state.phase == Phase::Loading {
        state.phase = Phase::Ready;
        popup.flush(window.app_handle(), &mut state);
    }
}

pub(crate) fn window_destroyed(app: &AppHandle, label: &str) {
    let Some(popup) = popup(label) else { return };
    let reopen = popup.state.lock().unwrap().destroyed();
    if reopen {
        popup.start(app);
    }
}

/// Build every panel, hidden, once the bar has opened. They then stay loaded,
/// so each opens instantly from the first click on.
pub(crate) fn prewarm(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(PREWARM_DELAY);
        for popup in &POPUPS {
            let build = popup.state.lock().unwrap().warm();
            if build {
                popup.start(&app);
                std::thread::sleep(PREWARM_GAP);
            }
        }
        super::settings::prewarm_settings(&app);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn state() -> State {
        State {
            phase: Phase::Absent,
            pending: VecDeque::new(),
        }
    }

    #[test]
    fn cold_popup_keeps_latest_open_and_toast_stack_keeps_order() {
        let mut flyout = state();
        assert!(flyout.defer(1, "opened", json!("claude")));
        assert!(!flyout.defer(1, "opened", json!("codex")));
        assert_eq!(flyout.pending, VecDeque::from([("opened", json!("codex"))]));

        let mut toasts = state();
        for order in 1..=4 {
            assert_eq!(toasts.defer(3, "toast", json!(order)), order == 1);
        }
        assert_eq!(
            toasts.pending,
            VecDeque::from([
                ("toast", json!(2)),
                ("toast", json!(3)),
                ("toast", json!(4))
            ])
        );
    }

    #[test]
    fn warm_builds_once_and_destroyed_rebuilds_only_for_waiting_events() {
        let mut popup = state();
        assert!(popup.warm());
        assert!(!popup.warm());
        popup.phase = Phase::Ready;
        assert!(!popup.destroyed());
        assert!(popup.phase == Phase::Absent);
        assert!(popup.defer(1, "opened", json!("menu")));
        assert!(popup.destroyed());
        assert!(popup.phase == Phase::Loading);
    }
}

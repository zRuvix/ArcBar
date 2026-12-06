//! On-demand WebViews for panels that only appear briefly.

use super::{flyout, menu, toasts};
use crate::apps::preview;
use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

const IDLE_TIMEOUT: Duration = Duration::from_secs(30);
const CHECK_INTERVAL: Duration = Duration::from_secs(5);

#[derive(PartialEq)]
enum Phase {
    Absent,
    Loading,
    Ready,
    Closing,
}

struct State {
    phase: Phase,
    pending: VecDeque<(&'static str, serde_json::Value)>,
    last_active: Option<Instant>,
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

    fn close_if_idle(&mut self, visible: bool, now: Instant) -> Option<Phase> {
        if visible {
            self.last_active = Some(now);
            return None;
        }
        if !matches!(self.phase, Phase::Ready | Phase::Loading)
            || !self
                .last_active
                .is_some_and(|last| now.saturating_duration_since(last) >= IDLE_TIMEOUT)
        {
            return None;
        }
        self.pending.clear();
        Some(std::mem::replace(&mut self.phase, Phase::Closing))
    }

    fn destroyed(&mut self) -> bool {
        if self.phase == Phase::Closing && !self.pending.is_empty() {
            self.phase = Phase::Loading;
            return true;
        }
        self.phase = Phase::Absent;
        self.pending.clear();
        false
    }
}

struct Popup {
    label: &'static str,
    create: fn(&AppHandle) -> tauri::Result<()>,
    queue_size: usize,
    state: Mutex<State>,
}

static POPUPS: [Popup; 7] = [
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
    Popup::new("preview", preview::create, 1),
    Popup::new("toasts", toasts::create, toasts::STACK_SIZE),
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
                last_active: None,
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

    fn close_idle(&self, app: &AppHandle) {
        let Some(window) = app.get_webview_window(self.label) else {
            return;
        };
        let visible = window.is_visible().unwrap_or(true);
        let phase = self
            .state
            .lock()
            .unwrap()
            .close_if_idle(visible, Instant::now());
        let Some(phase) = phase else { return };
        // Destroyed is handled after Tauri removes the old window label.
        if let Err(error) = window.destroy() {
            eprintln!("[arcbar] couldn't close {}: {error}", self.label);
            let mut state = self.state.lock().unwrap();
            state.phase = phase;
            if state.phase == Phase::Ready {
                self.flush(app, &mut state);
            }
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
    state.last_active = Some(Instant::now());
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
        state.last_active = Some(Instant::now());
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

pub(crate) fn start_idle_cleanup(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(CHECK_INTERVAL);
            let handle = app.clone();
            if app
                .run_on_main_thread(move || {
                    for popup in &POPUPS {
                        popup.close_idle(&handle);
                    }
                })
                .is_err()
            {
                break;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn state(now: Instant) -> State {
        State {
            phase: Phase::Absent,
            pending: VecDeque::new(),
            last_active: Some(now),
        }
    }

    #[test]
    fn cold_popup_keeps_latest_open_and_toast_stack_keeps_order() {
        let mut flyout = state(Instant::now());
        assert!(flyout.defer(1, "opened", json!("claude")));
        assert!(!flyout.defer(1, "opened", json!("codex")));
        assert_eq!(flyout.pending, VecDeque::from([("opened", json!("codex"))]));

        let mut toasts = state(Instant::now());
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
    fn idle_close_waits_for_hide_and_recreates_if_requested_during_destroy() {
        let now = Instant::now();
        let mut popup = state(now);
        popup.phase = Phase::Ready;
        let later = now + IDLE_TIMEOUT;
        assert!(popup.close_if_idle(true, later).is_none());
        assert!(popup.close_if_idle(false, later).is_none());
        assert!(matches!(
            popup.close_if_idle(false, later + IDLE_TIMEOUT),
            Some(Phase::Ready)
        ));
        assert!(!popup.defer(1, "opened", json!("reopen")));
        assert!(popup.destroyed());
        assert!(popup.phase == Phase::Loading);
        assert_eq!(popup.pending, VecDeque::from([("opened", json!("reopen"))]));
    }
}

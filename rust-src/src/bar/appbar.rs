//! Registers the bar window as a Windows "AppBar" (like the real taskbar).
//!
//! An AppBar reserves a strip of the screen, so maximized windows stop at the
//! bar instead of going underneath it. Works on the top or bottom edge.

use std::sync::{
    atomic::{AtomicU32, Ordering},
    Mutex,
};

use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTOPRIMARY},
    UI::{
        HiDpi::GetDpiForWindow,
        Shell::{
            DefSubclassProc, SHAppBarMessage, SetWindowSubclass, ABE_BOTTOM, ABE_TOP,
            ABM_NEW, ABM_QUERYPOS, ABM_REMOVE, ABM_SETPOS, ABN_FULLSCREENAPP, ABN_POSCHANGED,
            APPBARDATA,
        },
        WindowsAndMessaging::{
            SetWindowPos, HWND_BOTTOM, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            SWP_SHOWWINDOW, WM_APP, WM_DISPLAYCHANGE, WM_DPICHANGED, WM_SETTINGCHANGE,
        },
    },
};

/// Bar thickness in logical pixels (scaled by DPI) unless Settings › Dock
/// changes it. The bar's page is drawn for this height; other sizes zoom the
/// page (`bar_zoom`), so everything on the bar scales together.
pub const DEFAULT_BAR_SIZE: u32 = 80;
pub const MIN_BAR_SIZE: u32 = 56;
pub const MAX_BAR_SIZE: u32 = 104;
static BAR_SIZE: AtomicU32 = AtomicU32::new(DEFAULT_BAR_SIZE);

pub fn clamp_bar_size(size: u32) -> u32 {
    size.clamp(MIN_BAR_SIZE, MAX_BAR_SIZE)
}

pub fn bar_size() -> u32 {
    BAR_SIZE.load(Ordering::Relaxed)
}

/// The bar page's zoom for `size`: its layout is drawn for `DEFAULT_BAR_SIZE`.
pub fn bar_zoom(size: u32) -> f64 {
    clamp_bar_size(size) as f64 / DEFAULT_BAR_SIZE as f64
}

/// Use `size` from now on; before `register`, just remember it.
/// `reserve`: ask the shell for the new strip too (maximized windows move).
/// Without it only the bar window changes, for a live preview while the size
/// is being dragged; the strip follows on release.
pub fn set_bar_size(size: u32, reserve: bool) {
    let size = clamp_bar_size(size);
    BAR_SIZE.store(size, Ordering::Relaxed);
    if reserve {
        return reposition();
    }
    let (Some(state), Some(strip)) = (snapshot(), *STRIP.lock().unwrap()) else { return };
    let hwnd = HWND(state.hwnd as _);
    let height = scaled_height(hwnd);
    let mut rc = strip;
    match state.edge {
        Edge::Top => rc.bottom = rc.top + height,
        Edge::Bottom => rc.top = rc.bottom - height,
    }
    place(hwnd, rc);
}

/// The bar's height in device pixels on `hwnd`'s display.
fn scaled_height(hwnd: HWND) -> i32 {
    let dpi = unsafe { GetDpiForWindow(hwnd) }.max(96);
    (bar_size() * dpi / 96) as i32
}

/// Empty space at each end of the bar, as a fraction of the screen width
/// (the same at both ends, so the bar stays centred). Dragging either end of
/// the bar changes it. The window itself is inset, so the gaps never block clicks.
pub const DEFAULT_SIDE_GAP: f64 = 0.05;
/// Up to 30% each side: the bar never gets narrower than 40% of the screen.
pub const MAX_SIDE_GAP: f64 = 0.3;
static SIDE_GAP: Mutex<f64> = Mutex::new(DEFAULT_SIDE_GAP);
/// The strip the bar last got from the shell, for live resizing.
static STRIP: Mutex<Option<RECT>> = Mutex::new(None);

pub fn clamp_side_gap(gap: f64) -> f64 {
    if gap.is_finite() { gap.clamp(0.0, MAX_SIDE_GAP) } else { DEFAULT_SIDE_GAP }
}

/// Change the side gap and move the bar now. Only the window moves: the
/// reserved strip is full width either way, so the shell isn't asked again.
pub fn set_side_gap(gap: f64) {
    *SIDE_GAP.lock().unwrap() = clamp_side_gap(gap);
    let (Some(state), Some(rc)) = (snapshot(), *STRIP.lock().unwrap()) else { return };
    place(HWND(state.hwnd as _), rc);
}

/// Put the bar inside the reserved strip, inset by the side gap.
fn place(hwnd: HWND, rc: RECT) {
    let gap = ((rc.right - rc.left) as f64 * *SIDE_GAP.lock().unwrap()).round() as i32;
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            rc.left + gap,
            rc.top,
            rc.right - rc.left - gap * 2,
            rc.bottom - rc.top,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }
}

/// Message the shell sends us for AppBar notifications.
const CALLBACK_MSG: u32 = WM_APP + 1;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Edge {
    #[default]
    Top,
    Bottom,
}

#[derive(Clone, Copy)]
struct BarState {
    hwnd: isize, // HWND isn't Send, so keep it as an integer
    edge: Edge,
}

static STATE: Mutex<Option<BarState>> = Mutex::new(None);

fn snapshot() -> Option<BarState> {
    *STATE.lock().unwrap()
}

/// Put a window at the very top of the topmost band (above the bar).
pub fn raise_topmost(win: &WebviewWindow) {
    let Ok(raw) = win.hwnd() else { return };
    unsafe {
        let _ = SetWindowPos(
            HWND(raw.0 as _),
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

pub fn bar_hwnd() -> Option<isize> {
    snapshot().map(|s| s.hwnd)
}

pub fn current_edge() -> Edge {
    snapshot().map(|s| s.edge).unwrap_or_default()
}

fn new_abd(hwnd: HWND) -> APPBARDATA {
    APPBARDATA {
        cbSize: std::mem::size_of::<APPBARDATA>() as u32,
        hWnd: hwnd,
        ..Default::default()
    }
}

/// Must be called on the main (UI) thread — e.g. from Tauri's `setup`.
pub fn register(win: &WebviewWindow, edge: Edge) -> Result<(), String> {
    let raw = win.hwnd().map_err(|e| e.to_string())?;
    let hwnd = HWND(raw.0 as _);

    *STATE.lock().unwrap() = Some(BarState { hwnd: hwnd.0 as isize, edge });

    unsafe {
        let mut abd = new_abd(hwnd);
        abd.uCallbackMessage = CALLBACK_MSG;
        if SHAppBarMessage(ABM_NEW, &mut abd) == 0 {
            return Err("SHAppBarMessage(ABM_NEW) failed".into());
        }
        // Listen for shell notifications and display/DPI changes.
        let _ = SetWindowSubclass(hwnd, Some(subclass_proc), 1, 0);
    }

    reposition();
    Ok(())
}

/// Place the bar again (the Windows taskbar was hidden or shown, which
/// changes whether its strip may push the bar off the screen edge).
pub fn refresh() {
    reposition();
}

pub fn set_edge(edge: Edge) {
    if let Some(s) = STATE.lock().unwrap().as_mut() {
        s.edge = edge;
    }
    reposition();
}

pub fn unregister() {
    if let Some(s) = STATE.lock().unwrap().take() {
        unsafe {
            let mut abd = new_abd(HWND(s.hwnd as _));
            SHAppBarMessage(ABM_REMOVE, &mut abd);
        }
    }
}

/// Ask the shell for space on our edge of the primary monitor and move there.
fn reposition() {
    // Copy state and drop the lock before calling Win32 (the shell may send
    // us messages synchronously, which re-enter `subclass_proc`).
    let Some(state) = snapshot() else { return };
    let hwnd = HWND(state.hwnd as _);

    unsafe {
        let monitor = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return;
        }

        let height = scaled_height(hwnd);

        let mut abd = new_abd(hwnd);
        abd.uEdge = match state.edge {
            Edge::Top => ABE_TOP,
            Edge::Bottom => ABE_BOTTOM,
        };
        abd.rc = info.rcMonitor;
        let fit = |rc: &mut RECT| match state.edge {
            Edge::Top => rc.bottom = rc.top + height,
            Edge::Bottom => rc.top = rc.bottom - height,
        };

        fit(&mut abd.rc);
        let at_edge = abd.rc;
        // Shell may shrink/move the rect (e.g. the Windows taskbar is on that edge).
        SHAppBarMessage(ABM_QUERYPOS, &mut abd);
        fit(&mut abd.rc);

        // The Windows taskbar on our edge, hidden by Arcbar, still reserves
        // its strip when Windows won't auto-hide it there (Windows 11 only
        // auto-hides at the bottom). Don't sit below that empty strip: stay
        // at the screen edge and reserve only what the taskbar doesn't
        // already, so maximized windows still stop right under the bar.
        let pushed = match state.edge {
            Edge::Top => abd.rc.top - at_edge.top,
            Edge::Bottom => at_edge.bottom - abd.rc.bottom,
        };
        let rc = if pushed > 0 && crate::bar::taskbar::hidden_now() {
            let rest = (height - pushed).max(1);
            match state.edge {
                Edge::Top => {
                    abd.rc.top = at_edge.top + pushed;
                    abd.rc.bottom = abd.rc.top + rest;
                }
                Edge::Bottom => {
                    abd.rc.bottom = at_edge.bottom - pushed;
                    abd.rc.top = abd.rc.bottom - rest;
                }
            }
            SHAppBarMessage(ABM_SETPOS, &mut abd);
            at_edge
        } else {
            SHAppBarMessage(ABM_SETPOS, &mut abd);
            abd.rc
        };

        // Reserve the full-width strip, but draw the bar floating inside it.
        *STRIP.lock().unwrap() = Some(rc);
        place(hwnd, rc);
    }
}

unsafe extern "system" fn subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    unsafe {
        match msg {
            CALLBACK_MSG => {
                match wparam.0 as u32 {
                    ABN_POSCHANGED => reposition(),
                    // A fullscreen app (game/video) opened or closed: get out of its way.
                    ABN_FULLSCREENAPP => {
                        let after = if lparam.0 != 0 { HWND_BOTTOM } else { HWND_TOPMOST };
                        let _ = SetWindowPos(
                            hwnd,
                            Some(after),
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                        );
                    }
                    _ => {}
                }
                LRESULT(0)
            }
            WM_DISPLAYCHANGE | WM_DPICHANGED | WM_SETTINGCHANGE => {
                // Let tao handle it first, then snap back into place.
                let r = DefSubclassProc(hwnd, msg, wparam, lparam);
                reposition();
                r
            }
            _ => DefSubclassProc(hwnd, msg, wparam, lparam),
        }
    }
}

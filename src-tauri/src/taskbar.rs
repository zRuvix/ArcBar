//! Hides the native Windows taskbar while Arcbar runs, and restores it on exit.
//!
//! Plain auto-hide isn't enough: the taskbar slides back up whenever the mouse
//! touches the screen edge — exactly where our bar sits. So we:
//!   1. switch the taskbar to auto-hide (so it stops reserving screen space),
//!   2. hide its window outright,
//!   3. keep re-hiding it, because Windows sometimes shows it again
//!      (Start menu, explorer restart, display changes).

use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::Duration,
};

use windows::{
    core::w,
    Win32::{
        Foundation::{HWND, LPARAM},
        UI::{
            Shell::{SHAppBarMessage, ABM_GETSTATE, ABM_SETSTATE, ABS_AUTOHIDE, APPBARDATA},
            WindowsAndMessaging::{FindWindowExW, FindWindowW, IsWindowVisible, ShowWindow, SW_HIDE, SW_SHOW},
        },
    },
};

static HIDDEN: AtomicBool = AtomicBool::new(false);
static WATCHDOG: AtomicBool = AtomicBool::new(false);
/// Taskbar state (auto-hide etc.) from before we touched it.
static ORIGINAL_STATE: Mutex<Option<u32>> = Mutex::new(None);

/// Primary taskbar plus the ones on other monitors.
fn taskbars() -> Vec<HWND> {
    let mut out = Vec::new();
    unsafe {
        if let Ok(h) = FindWindowW(w!("Shell_TrayWnd"), None) {
            out.push(h);
        }
        let mut prev: Option<HWND> = None;
        while let Ok(h) = FindWindowExW(None, prev, w!("Shell_SecondaryTrayWnd"), None) {
            if h.is_invalid() {
                break;
            }
            out.push(h);
            prev = Some(h);
        }
    }
    out
}

fn abd(hwnd: HWND) -> APPBARDATA {
    APPBARDATA {
        cbSize: std::mem::size_of::<APPBARDATA>() as u32,
        hWnd: hwnd,
        ..Default::default()
    }
}

fn set_state(primary: HWND, state: u32) {
    unsafe {
        let mut data = abd(primary);
        data.lParam = LPARAM(state as isize);
        SHAppBarMessage(ABM_SETSTATE, &mut data);
    }
}

pub fn is_hidden() -> bool {
    HIDDEN.load(Ordering::SeqCst)
}

pub fn hide() {
    let bars = taskbars();
    let Some(&primary) = bars.first() else { return };

    {
        let mut orig = ORIGINAL_STATE.lock().unwrap();
        if orig.is_none() {
            let state = unsafe { SHAppBarMessage(ABM_GETSTATE, &mut abd(primary)) } as u32;
            *orig = Some(state);
        }
        set_state(primary, orig.unwrap() | ABS_AUTOHIDE);
    }

    for h in &bars {
        unsafe {
            let _ = ShowWindow(*h, SW_HIDE);
        }
    }
    HIDDEN.store(true, Ordering::SeqCst);
    start_watchdog();
}

pub fn show() {
    HIDDEN.store(false, Ordering::SeqCst);
    let bars = taskbars();
    if let (Some(&primary), Some(state)) = (bars.first(), ORIGINAL_STATE.lock().unwrap().take()) {
        set_state(primary, state);
    }
    for h in bars {
        unsafe {
            let _ = ShowWindow(h, SW_SHOW);
        }
    }
}

fn start_watchdog() {
    if WATCHDOG.swap(true, Ordering::SeqCst) {
        return;
    }
    thread::spawn(|| loop {
        thread::sleep(Duration::from_millis(250));
        if !HIDDEN.load(Ordering::SeqCst) {
            continue;
        }
        for h in taskbars() {
            unsafe {
                if IsWindowVisible(h).as_bool() {
                    let _ = ShowWindow(h, SW_HIDE);
                }
            }
        }
    });
}

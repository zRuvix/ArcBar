//! Live window events from Windows, the same ones the real taskbar gets.
//!
//! The bar window registers as a "shell hook" window, so Windows tells it the
//! moment a top-level window opens, closes, gets focus or changes its title,
//! and when an app flashes its window to ask for attention (a Discord mention,
//! a call, a new message…). We forward these to the bar page:
//!
//! * `windows-changed` — refresh the app list now instead of at the next poll,
//!   so a newly opened app and the focus indicator show up instantly.
//! * `app-attention` (window handle) — that app wants you: blink its icon and
//!   badge it until you open it. This works for any app that flashes, which
//!   is the public signal; the unread badges apps draw on the Windows taskbar
//!   go through a private channel only Explorer's taskbar can read.

use std::sync::OnceLock;

use tauri::{AppHandle, Emitter};
use windows::{
    core::w,
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        UI::{
            Shell::{DefSubclassProc, SetWindowSubclass},
            WindowsAndMessaging::{RegisterShellHookWindow, RegisterWindowMessageW},
        },
    },
};

const HSHELL_WINDOWCREATED: usize = 1;
const HSHELL_WINDOWDESTROYED: usize = 2;
const HSHELL_WINDOWACTIVATED: usize = 4;
const HSHELL_REDRAW: usize = 6;
const HSHELL_WINDOWREPLACED: usize = 13;
const HSHELL_HIGHBIT: usize = 0x8000;
/// HSHELL_REDRAW | HSHELL_HIGHBIT: a window is flashing for attention.
const HSHELL_FLASH: usize = HSHELL_REDRAW | HSHELL_HIGHBIT;
/// HSHELL_WINDOWACTIVATED | HSHELL_HIGHBIT: activated by a full-screen app.
const HSHELL_RUDEAPPACTIVATED: usize = HSHELL_WINDOWACTIVATED | HSHELL_HIGHBIT;

static APP: OnceLock<AppHandle> = OnceLock::new();
static SHELL_MSG: OnceLock<u32> = OnceLock::new();

/// Start listening. Call once on the main thread with the bar's window handle.
pub fn install(app: &AppHandle, bar: isize) {
    let _ = APP.set(app.clone());
    let hwnd = HWND(bar as _);
    unsafe {
        let msg = RegisterWindowMessageW(w!("SHELLHOOK"));
        if msg == 0 {
            return;
        }
        let _ = SHELL_MSG.set(msg);
        if SetWindowSubclass(hwnd, Some(proc), 0x5348_4B00, 0).as_bool() {
            let _ = RegisterShellHookWindow(hwnd);
        }
    }
}

unsafe extern "system" fn proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    if Some(&msg) == SHELL_MSG.get() {
        if let Some(app) = APP.get() {
            match wparam.0 {
                HSHELL_FLASH => {
                    let _ = app.emit("app-attention", lparam.0);
                }
                HSHELL_WINDOWCREATED
                | HSHELL_WINDOWDESTROYED
                | HSHELL_WINDOWACTIVATED
                | HSHELL_RUDEAPPACTIVATED
                | HSHELL_REDRAW
                | HSHELL_WINDOWREPLACED => {
                    let _ = app.emit("windows-changed", ());
                }
                _ => {}
            }
        }
        return LRESULT(0);
    }
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}

//! Arcbar's recovery helper. When Arcbar goes away (quit, crash or kill), it
//! puts back what Arcbar changed:
//! * stdin "H": hides Explorer's primary taskbar while Arcbar's pipe is open,
//!   and shows it again afterwards.
//! * `--banners <arcbar pid> <journal>`: starts a banner watcher that is not
//!   part of Arcbar's process tree (so ending Arcbar's tree, as the dev
//!   tool's rebuild or Task Manager's "End process tree" does, can't take it
//!   down too), confirms with "N" on stdout, and exits.
//! * `--watch-banners <arcbar pid> <journal>`: that watcher. It waits for the
//!   Arcbar process to end, then restores Windows' notification banners from
//!   the journal (empty or gone after a clean restore, so nothing to do).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    io::{self, Read, Write},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Command, Stdio},
    sync::mpsc::{self, RecvTimeoutError},
    thread,
    time::Duration,
};

#[path = "../system/banner_store.rs"]
mod banner_store;

use windows::{
    core::w,
    Win32::{
        Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError, HWND, LPARAM},
        System::Threading::CreateMutexW,
        UI::{
            Shell::{ABM_GETSTATE, ABM_SETSTATE, ABS_AUTOHIDE, APPBARDATA, SHAppBarMessage},
            WindowsAndMessaging::{FindWindowW, GetSystemMetrics, IsWindowVisible, SM_CMONITORS, SW_HIDE, SW_SHOWNA, ShowWindow},
        },
    },
};

const INTERVAL: Duration = Duration::from_millis(250);

fn main() -> io::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("--banners") => return start_banner_watch(&args),
        Some("--watch-banners") => return watch_banners(&args),
        _ => {}
    }

    let mut request = [0];
    if io::stdin().read_exact(&mut request).is_err() || request != *b"H" {
        return Ok(());
    }

    // Keep separate Arcbar instances from saving and restoring conflicting states.
    let owner = unsafe { CreateMutexW(None, false, w!("Local\\com.ruvix.arcbar.taskbar-recovery")) }?;
    let running = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
    let result = if running { send(b"B") } else { watch() };
    let _ = unsafe { CloseHandle(owner) };
    result
}

/// `<pid> <journal>` from the command line.
fn banner_args(args: &[String]) -> Option<(u32, PathBuf)> {
    let pid = args.get(2)?.parse().ok()?;
    let journal = PathBuf::from(args.get(3)?);
    Some((pid, journal))
}

/// Start the watcher as its own process, outside Arcbar's tree and (where
/// Windows allows it) outside any job Arcbar runs in, then report "N" once
/// it's watching and exit, leaving it parentless.
fn start_banner_watch(args: &[String]) -> io::Result<()> {
    use windows::Win32::System::Threading::{CREATE_BREAKAWAY_FROM_JOB, CREATE_NO_WINDOW};
    let Some((pid, journal)) = banner_args(args) else { return Ok(()) };
    let spawn = |flags: u32| {
        Command::new(std::env::current_exe()?)
            .arg("--watch-banners")
            .arg(pid.to_string())
            .arg(&journal)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(flags)
            .spawn()
    };
    let mut watcher = spawn(CREATE_NO_WINDOW.0 | CREATE_BREAKAWAY_FROM_JOB.0)
        .or_else(|_| spawn(CREATE_NO_WINDOW.0))?;
    let mut ready = [0];
    watcher.stdout.take().unwrap().read_exact(&mut ready)?;
    if ready == *b"N" { send(b"N") } else { Err(io::Error::other("The banner watcher didn't start.")) }
}

/// Wait for Arcbar to end, then restore the banners from the journal.
fn watch_banners(args: &[String]) -> io::Result<()> {
    use windows::Win32::System::Threading::{OpenProcess, WaitForSingleObject, INFINITE, PROCESS_SYNCHRONIZE};
    let Some((pid, journal)) = banner_args(args) else { return Ok(()) };
    match unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) } {
        Ok(arcbar) => {
            send(b"N")?;
            unsafe {
                WaitForSingleObject(arcbar, INFINITE);
                let _ = CloseHandle(arcbar);
            }
        }
        // Already gone: restore straight away.
        Err(_) => {
            let _ = send(b"N");
        }
    }
    banner_store::restore(&journal)
}

fn send(status: &[u8]) -> io::Result<()> {
    let mut stdout = io::stdout().lock();
    stdout.write_all(status)?;
    stdout.flush()
}

fn primary() -> Option<HWND> {
    unsafe { FindWindowW(w!("Shell_TrayWnd"), None).ok() }
}

fn watch() -> io::Result<()> {
    let Some(hwnd) = primary() else { return send(b"M") };
    let (tx, rx) = mpsc::channel::<()>();
    thread::spawn(move || {
        let _ = io::copy(&mut io::stdin().lock(), &mut io::sink());
        drop(tx);
    });

    let mut original = None;
    hide(hwnd, &mut original);
    // A broken confirmation pipe also goes through the restoration path.
    let ready = send(b"H");
    if ready.is_ok() {
        while rx.recv_timeout(INTERVAL) == Err(RecvTimeoutError::Timeout) {
            if let Some(hwnd) = primary() {
                hide(hwnd, &mut original);
            }
        }
    }

    // Explorer normally survives Arcbar. If it is restarting concurrently,
    // allow the primary taskbar a moment to come back before restoring state.
    let mut hwnd = primary();
    for _ in 0..8 {
        if hwnd.is_some() || original.is_none() { break; }
        thread::sleep(INTERVAL);
        hwnd = primary();
    }
    if let Some(hwnd) = hwnd {
        restore_autohide(hwnd, &mut original);
        unsafe { let _ = ShowWindow(hwnd, SW_SHOWNA); }
    } else if original.is_some() {
        return Err(io::Error::other("The primary Windows taskbar didn't return."));
    }
    ready
}

fn hide(hwnd: HWND, original: &mut Option<u32>) {
    unsafe {
        // Auto-hide is a Windows-wide preference. Leave it alone while there
        // are secondary displays so their native taskbars behave as configured.
        if GetSystemMetrics(SM_CMONITORS) == 1 {
            let state = SHAppBarMessage(ABM_GETSTATE, &mut appbar_data(hwnd)) as u32;
            if state & ABS_AUTOHIDE == 0 {
                original.get_or_insert(state);
                set_state(hwnd, state | ABS_AUTOHIDE);
            }
        } else {
            restore_autohide(hwnd, original);
        }

        if IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
    }
}

fn appbar_data(hwnd: HWND) -> APPBARDATA {
    APPBARDATA { cbSize: std::mem::size_of::<APPBARDATA>() as u32, hWnd: hwnd, ..Default::default() }
}

fn set_state(hwnd: HWND, state: u32) {
    let mut data = appbar_data(hwnd);
    data.lParam = LPARAM(state as isize);
    unsafe { SHAppBarMessage(ABM_SETSTATE, &mut data); }
}

fn restore_autohide(hwnd: HWND, original: &mut Option<u32>) {
    if let Some(state) = original.take() {
        set_state(hwnd, state);
    }
}

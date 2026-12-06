//! Owns the lifetime of the separate Windows taskbar recovery process.

use std::{
    io::{Read, Write},
    os::windows::process::CommandExt,
    process::{Child, Command, Stdio},
    sync::Mutex,
};

use windows::Win32::System::Threading::CREATE_NO_WINDOW;

static RECOVERY: Mutex<Option<Child>> = Mutex::new(None);

/// Arcbar has the Windows taskbar hidden. A lock-free copy of that state for
/// the bar's placement, which runs inside window messages and must not wait.
static HIDDEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Without locking: is the Windows taskbar hidden by Arcbar right now?
pub fn hidden_now() -> bool {
    HIDDEN.load(std::sync::atomic::Ordering::Relaxed)
}

pub fn is_hidden() -> bool {
    RECOVERY.lock().unwrap().as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(None)))
}

pub fn hide() -> Result<(), String> {
    let mut recovery = RECOVERY.lock().unwrap();
    if recovery.as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(None))) {
        return Ok(());
    }

    let exe = std::env::current_exe().map_err(|error| error.to_string())?
        .with_file_name("arcbar-taskbar-recovery.exe");
    let mut child = Command::new(exe)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW.0)
        .spawn().map_err(|error| format!("Couldn't start Windows taskbar recovery. {error}"))?;

    let mut status = [0];
    let ready = child.stdin.as_mut().unwrap().write_all(b"H")
        .and_then(|()| child.stdout.take().unwrap().read_exact(&mut status));
    if ready.is_err() || status != *b"H" {
        let _ = child.wait();
        return Err(match status[0] {
            b'B' => "Another Arcbar instance is managing the Windows taskbar.",
            b'M' => "Arcbar couldn't find the primary Windows taskbar.",
            _ => "Arcbar couldn't hide the Windows taskbar.",
        }.into());
    }

    *recovery = Some(child);
    HIDDEN.store(true, std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

pub fn show() -> Result<(), String> {
    let mut recovery = RECOVERY.lock().unwrap();
    HIDDEN.store(false, std::sync::atomic::Ordering::Relaxed);
    if let Some(child) = recovery.as_mut() {
        // wait closes the child's stdin. A forced exit also closes the pipe.
        let status = child.wait().map_err(|error| format!("Couldn't restore the Windows taskbar. {error}"))?;
        *recovery = None;
        if !status.success() {
            return Err("Couldn't restore the Windows taskbar.".into());
        }
    }
    Ok(())
}

// ------------------------------------------------------------- position

/// Where Windows 11 keeps its taskbar's edge (0 left, 1 top, 2 right,
/// 3 bottom), the setting Settings > Personalisation > Taskbar writes.
const ADVANCED: windows::core::PCWSTR = windows::core::w!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced");
const LOCATION: windows::core::PCWSTR = windows::core::w!("TaskbarLocation");

/// Put Windows' taskbar on the same edge as the bar, so the two never sit on
/// opposite edges. Explorer moves it at once when told the setting changed,
/// like Settings does. Windows builds without this setting are left alone.
pub fn follow_edge(edge: crate::bar::appbar::Edge) {
    use windows::Win32::{
        Foundation::{LPARAM, WPARAM},
        System::Registry::{RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_DWORD, RRF_RT_REG_DWORD},
        UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE},
    };
    let want: u32 = match edge {
        crate::bar::appbar::Edge::Top => 1,
        crate::bar::appbar::Edge::Bottom => 3,
    };
    let mut current: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    let read = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, ADVANCED, LOCATION, RRF_RT_REG_DWORD, None, Some(&mut current as *mut u32 as *mut _), Some(&mut size))
    };
    if read.is_err() || current == want {
        return; // an older Windows without top/bottom choice, or already there
    }
    unsafe {
        let bytes = want.to_le_bytes();
        if RegSetKeyValueW(HKEY_CURRENT_USER, ADVANCED, LOCATION, REG_DWORD.0, Some(bytes.as_ptr() as *const _), 4).is_err() {
            return;
        }
        let what = windows::core::w!("TraySettings");
        let _ = SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            WPARAM(0),
            LPARAM(what.as_ptr() as isize),
            SMTO_ABORTIFHUNG,
            3000,
            None,
        );
    }
}

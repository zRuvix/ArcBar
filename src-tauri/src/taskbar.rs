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

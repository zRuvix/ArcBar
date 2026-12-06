//! Arcbar's own notification toasts in place of Windows' banners.
//!
//! While the feature is on, Windows' banners are switched off app by app
//! (banner_store.rs, journal first). They come back:
//! * when you turn the feature off in Settings,
//! * when Arcbar quits (Windows' banners return while Arcbar isn't running),
//! * at the next launch, if a run ended without restoring,
//! * at once if Arcbar is killed or crashes: the recovery helper waits on a
//!   pipe to this process and restores from the journal when it breaks.
//!
//! Notifications still reach Windows' notification store and centre either
//! way; only the pop-up banner is Arcbar's.

use std::{
    io::{Read, Write},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
};

use tauri::{AppHandle, Manager};
use windows::Win32::System::Threading::CREATE_NO_WINDOW;

use super::banner_store as store;

struct State {
    journal: PathBuf,
    /// The recovery helper watching this process (restores after a crash).
    guard: Option<Child>,
    on: bool,
}

static STATE: Mutex<Option<State>> = Mutex::new(None);

/// Senders whose banners Windows keeps: calls and alarms need answering or
/// snoozing in place, which only Windows' own banner can do.
pub fn exempt(aumid: &str) -> bool {
    let a = aumid.to_ascii_lowercase();
    a.contains("windowsalarms") || a.contains("systemtoast.calling") || a.contains("incomingcall")
}

/// At launch: first put back anything a previous run left switched off (it
/// ended without restoring), then switch off again if the feature is on.
pub fn start(app: &AppHandle, on: bool) {
    let Ok(dir) = app.path().app_config_dir() else { return };
    let journal = dir.join("banners.txt");
    if let Err(error) = store::restore(&journal) {
        eprintln!("[arcbar] restoring Windows' notification banners: {error}");
    }
    *STATE.lock().unwrap() = Some(State { journal, guard: None, on: false });
    if on && let Err(error) = set_enabled(true) {
        eprintln!("[arcbar] {error}");
    }
}

pub fn is_on() -> bool {
    STATE.lock().unwrap().as_ref().is_some_and(|s| s.on)
}

/// Turn Arcbar's toasts on (Windows' banners off) or off (banners back).
pub fn set_enabled(on: bool) -> Result<(), String> {
    let mut state = STATE.lock().unwrap();
    let s = state.as_mut().ok_or("Arcbar's notifications aren't ready yet.")?;
    if s.on == on {
        return Ok(());
    }
    if on {
        if let Err(error) = start_guard(s) {
            // The next launch still restores; carry on.
            eprintln!("[arcbar] {error}");
        }
        s.on = true;
        hide(s, store::known_apps())
    } else {
        s.on = false;
        let restored = store::restore(&s.journal)
            .map_err(|error| format!("Couldn't turn Windows' notification banners back on for every app. {error}"));
        stop_guard(s);
        restored
    }
}

/// An app notified: if it's new to Windows' settings, switch its banners off
/// too. (Its very first banner may already have shown.)
pub fn cover(aumid: &str) {
    let mut state = STATE.lock().unwrap();
    if let Some(s) = state.as_mut().filter(|s| s.on) {
        let _ = hide(s, vec![aumid.to_string()]);
    }
}

/// Quitting: Windows' banners come back while Arcbar isn't running.
pub fn shutdown() {
    let mut state = STATE.lock().unwrap();
    if let Some(s) = state.as_mut().filter(|s| s.on) {
        if let Err(error) = store::restore(&s.journal) {
            eprintln!("[arcbar] restoring Windows' notification banners: {error}");
        }
        stop_guard(s);
    }
}

/// Switch banners off for `apps`, journalling each one's value first. Apps
/// already off (your own choice) and exempt apps are left alone, so restoring
/// only ever touches what Arcbar changed.
fn hide(s: &State, apps: Vec<String>) -> Result<(), String> {
    let mut entries = store::load(&s.journal);
    let mut fresh: Vec<store::Entry> = Vec::new();
    for aumid in apps {
        let known = |list: &[store::Entry]| list.iter().any(|(a, _)| a.eq_ignore_ascii_case(&aumid));
        if exempt(&aumid) || known(&entries) || known(&fresh) {
            continue;
        }
        let current = store::read(&aumid);
        if current == Some(0) {
            continue;
        }
        fresh.push((aumid, current));
    }
    if fresh.is_empty() {
        return Ok(());
    }
    entries.extend(fresh.iter().cloned());
    store::save(&s.journal, &entries).map_err(|error| format!("Couldn't save Arcbar's notification journal. {error}"))?;
    for (aumid, _) in &fresh {
        if let Err(error) = store::write(aumid, Some(0)) {
            eprintln!("[arcbar] hiding banners for {aumid}: {error}");
        }
    }
    Ok(())
}

/// Start the recovery helper in banner mode: it restores from the journal if
/// this process goes away without doing it.
fn start_guard(s: &mut State) -> Result<(), String> {
    if s.guard.as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None))) {
        return Ok(());
    }
    let exe = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("arcbar-taskbar-recovery.exe");
    let mut child = Command::new(exe)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW.0)
        .spawn()
        .map_err(|error| format!("Couldn't start notification recovery. {error}"))?;
    let request = format!("N{}\n", s.journal.display());
    let mut ack = [0];
    let ready = child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(request.as_bytes())
        .and_then(|()| child.stdout.take().unwrap().read_exact(&mut ack));
    if ready.is_err() || ack != *b"N" {
        let _ = child.kill();
        let _ = child.wait();
        return Err("Notification recovery didn't start.".into());
    }
    s.guard = Some(child);
    Ok(())
}

/// Closing its stdin tells the helper Arcbar is done; the journal is already
/// gone after a clean restore, so it finds nothing to do.
fn stop_guard(s: &mut State) {
    if let Some(mut child) = s.guard.take() {
        drop(child.stdin.take());
        let _ = child.wait();
    }
}

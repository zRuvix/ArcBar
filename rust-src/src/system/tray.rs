//! The app tray: apps that put an icon in the Windows notification area and
//! are running right now. Windows 11 records every tray icon it has seen under
//! HKCU\Control Panel\NotifyIconSettings (exe path + a PNG snapshot of the
//! icon), so we read that and keep the entries whose program is running.

use std::{collections::HashMap, ffi::c_void};

use base64::Engine;
use serde::Serialize;
use windows::{
    core::{GUID, PCWSTR, PWSTR},
    Win32::{
        Foundation::{CloseHandle, ERROR_SUCCESS, HWND, LPARAM},
        System::{
            Com::CoTaskMemFree,
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
            Registry::{
                RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER,
                KEY_READ, RRF_RT_REG_BINARY, RRF_RT_REG_SZ,
            },
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
        UI::{
            Shell::{SHGetKnownFolderPath, KF_FLAG_DEFAULT},
            WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId},
        },
    },
};

use crate::apps::{self, wide};

#[derive(Serialize, Clone)]
pub struct TrayApp {
    /// Executable path; identifies the app for open / quit.
    pub path: String,
    pub name: String,
    /// PNG data URL of its tray icon, if Windows kept a snapshot.
    pub icon: Option<String>,
}

const SETTINGS_KEY: &str = r"Control Panel\NotifyIconSettings";

/// Running apps that have a tray icon, in a stable (alphabetical) order.
pub fn list() -> Vec<TrayApp> {
    let running = running_processes();
    let own = std::env::current_exe().ok().map(|p| p.to_string_lossy().to_lowercase());

    let mut out: Vec<TrayApp> = Vec::new();
    for entry in registry_entries() {
        let key = entry.path.to_lowercase();
        if !running.contains_key(&key) || Some(&key) == own.as_ref() || is_shell_host(&key) {
            continue;
        }
        if out.iter().any(|a| a.path.eq_ignore_ascii_case(&entry.path)) {
            continue;
        }
        let name = apps::display_name(&entry.path);
        let name = if name.is_empty() { entry.tooltip.unwrap_or_default() } else { name };
        let icon = entry.icon.or_else(|| apps::icon(&entry.path));
        out.push(TrayApp { path: entry.path, name, icon });
    }
    out.sort_by_key(|a| a.name.to_lowercase());
    out
}

/// Windows' own tray icons (volume, network, Explorer, …) aren't apps.
fn is_shell_host(path: &str) -> bool {
    ["\\explorer.exe", "\\rundll32.exe", "\\sihost.exe", "\\securityhealthsystray.exe"]
        .iter()
        .any(|s| path.ends_with(s))
}

/// Bring the app forward: focus one of its windows, or start it again — tray
/// apps (Discord, Spotify, …) answer a second launch by showing their window.
pub fn open(path: &str) {
    let pids = running_processes().remove(&path.to_lowercase()).unwrap_or_default();
    if let Some(&(_, hwnd)) = app_windows(&pids).first() {
        apps::activate(hwnd);
        return;
    }
    // Store apps can't be started by exe path; use their AppUserModelID.
    match pids.iter().find_map(|&pid| apps::process_aumid(pid)) {
        Some(aumid) => apps::launch(&format!("{}{aumid}", apps::SHELL_APPS)),
        None => apps::launch(path),
    }
}

/// Quit a background app the way installers and Windows Update close running
/// programs: Windows' Restart Manager tells every window of every process of
/// the app — hidden ones included, which is all a tray-only app has — that it
/// must close, so it saves what it needs and exits. Nothing is forced: if the
/// app refuses (say, unsaved work it won't drop), it keeps running and we say
/// so. All processes of the exe are one app here (a browser runs many).
pub fn quit(path: &str) -> Result<(), String> {
    use windows::Win32::{
        Foundation::{ERROR_SUCCESS, FILETIME},
        System::{
            RestartManager::{
                RmEndSession, RmRegisterResources, RmShutdown, RmStartSession, CCH_RM_SESSION_KEY,
                RM_UNIQUE_PROCESS,
            },
            Threading::GetProcessTimes,
        },
    };
    let pids = running_processes().remove(&path.to_lowercase()).unwrap_or_default();
    if pids.is_empty() {
        return Ok(()); // already gone
    }
    // Each process by id and start time, so a recycled id can't be mistaken.
    let procs: Vec<RM_UNIQUE_PROCESS> = pids
        .iter()
        .filter_map(|&pid| unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let (mut start, mut a, mut b, mut c) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
            let ok = GetProcessTimes(h, &mut start, &mut a, &mut b, &mut c);
            let _ = CloseHandle(h);
            ok.ok()?;
            Some(RM_UNIQUE_PROCESS { dwProcessId: pid, ProcessStartTime: start })
        })
        .collect();
    let failed = || "The app didn't close. It may have unsaved work: open it and use its own Quit command.".to_string();
    unsafe {
        let mut session = 0u32;
        let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
        if RmStartSession(&mut session, None, PWSTR(key.as_mut_ptr())) != ERROR_SUCCESS {
            return Err("Couldn't ask the app to quit.".into());
        }
        let registered = RmRegisterResources(session, None, Some(&procs), None);
        // 0: ask, never force.
        let result = if registered == ERROR_SUCCESS { RmShutdown(session, 0, None) } else { registered };
        let _ = RmEndSession(session);
        if result != ERROR_SUCCESS {
            return Err(failed());
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- processes

/// Lower-cased exe path -> process ids.
fn running_processes() -> HashMap<String, Vec<u32>> {
    let mut map: HashMap<String, Vec<u32>> = HashMap::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return map };
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut ok = Process32FirstW(snap, &mut e).is_ok();
        while ok {
            if let Some(path) = pid_path(e.th32ProcessID) {
                map.entry(path.to_lowercase()).or_default().push(e.th32ProcessID);
            }
            ok = Process32NextW(snap, &mut e).is_ok();
        }
        let _ = CloseHandle(snap);
    }
    map
}

fn pid_path(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut size);
        let _ = CloseHandle(h);
        ok.ok()?;
        Some(String::from_utf16_lossy(&buf[..size as usize]))
    }
}

/// Visible, taskbar-style windows owned by any of the requested processes.
fn app_windows(pids: &[u32]) -> Vec<(u32, isize)> {
    struct Find<'a> {
        pids: &'a [u32],
        windows: Vec<(u32, isize)>,
    }
    unsafe extern "system" fn each(hwnd: HWND, lparam: LPARAM) -> windows::core::BOOL {
        let f = unsafe { &mut *(lparam.0 as *mut Find<'_>) };
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        if f.pids.contains(&pid) && apps::is_taskbar_window(hwnd) {
            f.windows.push((pid, hwnd.0 as isize));
        }
        windows::core::BOOL(1)
    }
    if pids.is_empty() { return Vec::new(); }
    let mut f = Find { pids, windows: Vec::new() };
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut f as *mut _ as isize));
    }
    f.windows
}

// ---------------------------------------------------------------- registry

struct Entry {
    path: String,
    tooltip: Option<String>,
    icon: Option<String>,
}

fn registry_entries() -> Vec<Entry> {
    let mut out = Vec::new();
    unsafe {
        let mut root = HKEY::default();
        let sub = wide(SETTINGS_KEY);
        if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(sub.as_ptr()), None, KEY_READ, &mut root) != ERROR_SUCCESS {
            return out;
        }
        let mut i = 0;
        loop {
            let mut name = [0u16; 256];
            let mut len = name.len() as u32;
            if RegEnumKeyExW(root, i, Some(PWSTR(name.as_mut_ptr())), &mut len, None, None, None, None)
                != ERROR_SUCCESS
            {
                break;
            }
            i += 1;
            let child: Vec<u16> = name[..len as usize].iter().copied().chain(std::iter::once(0)).collect();
            let Some(raw) = reg_string(root, &child, "ExecutablePath") else { continue };
            let Some(path) = resolve_known_folder(&raw) else { continue };
            out.push(Entry {
                path,
                tooltip: reg_string(root, &child, "InitialTooltip").filter(|s| !s.is_empty()),
                icon: reg_binary(root, &child, "IconSnapshot").map(|png| {
                    format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))
                }),
            });
        }
        let _ = RegCloseKey(root);
    }
    out
}

unsafe fn reg_string(root: HKEY, child: &[u16], value: &str) -> Option<String> {
    let data = unsafe { reg_value(root, child, value, RRF_RT_REG_SZ.0)? };
    let words: Vec<u16> = data.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let s = String::from_utf16_lossy(&words);
    Some(s.trim_end_matches('\0').to_string())
}

unsafe fn reg_binary(root: HKEY, child: &[u16], value: &str) -> Option<Vec<u8>> {
    unsafe { reg_value(root, child, value, RRF_RT_REG_BINARY.0) }.filter(|d| d.starts_with(b"\x89PNG"))
}

unsafe fn reg_value(root: HKEY, child: &[u16], value: &str, kind: u32) -> Option<Vec<u8>> {
    use windows::Win32::System::Registry::REG_ROUTINE_FLAGS;
    let v = wide(value);
    let flags = REG_ROUTINE_FLAGS(kind);
    let mut size = 0u32;
    unsafe {
        if RegGetValueW(root, PCWSTR(child.as_ptr()), PCWSTR(v.as_ptr()), flags, None, None, Some(&mut size))
            != ERROR_SUCCESS
            || size == 0
        {
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        if RegGetValueW(
            root,
            PCWSTR(child.as_ptr()),
            PCWSTR(v.as_ptr()),
            flags,
            None,
            Some(buf.as_mut_ptr() as *mut c_void),
            Some(&mut size),
        ) != ERROR_SUCCESS
        {
            return None;
        }
        buf.truncate(size as usize);
        Some(buf)
    }
}

/// "{6D809377-…}\Discord\Discord.exe" -> "C:\Program Files\Discord\Discord.exe".
pub(crate) fn resolve_known_folder(raw: &str) -> Option<String> {
    let Some(rest) = raw.strip_prefix('{') else { return Some(raw.to_string()) };
    let (guid, tail) = rest.split_once('}')?;
    let guid = GUID::try_from(guid).ok()?;
    unsafe {
        let p = SHGetKnownFolderPath(&guid, KF_FLAG_DEFAULT, None).ok()?;
        let base = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as *const c_void));
        Some(format!("{}{}", base?, tail))
    }
}

#[cfg(test)]
mod quit_tests {
    /// Opens Notepad and quits it through Restart Manager: run with --ignored.
    #[test]
    #[ignore]
    fn quits_a_running_app_gracefully() {
        let mut child = std::process::Command::new("notepad.exe").spawn().unwrap();
        // Notepad hands off to its packaged copy, which takes a moment to start.
        let find = || super::running_processes().into_keys().find(|p| p.ends_with("\notepad.exe"));
        let mut path = None;
        for _ in 0..40 {
            std::thread::sleep(std::time::Duration::from_millis(200));
            path = find();
            if path.is_some() { break; }
        }
        let path = path.expect("notepad running");
        std::thread::sleep(std::time::Duration::from_millis(1000)); // let its window come up
        super::quit(&path).expect("quit");
        std::thread::sleep(std::time::Duration::from_millis(800));
        assert!(!super::running_processes().contains_key(&path), "still running");
        let _ = child.kill();
    }
}

//! The desktop wallpaper, for the bar's liquid glass.
//!
//! A transparent WebView can't see the desktop behind it, so CSS
//! backdrop-filter has nothing to blur or bend. The bar is an appbar
//! (maximized windows stop at its edge), so what sits behind it is almost
//! always the wallpaper: we hand that image to the page, which lays it out
//! exactly as Windows does and refracts it inside the glass.
//!
//! A live wallpaper (Lively, Wallpaper Engine…) draws over that image, so
//! then we hand over nothing: the bar stays plainly see-through and the
//! moving wallpaper shows through it.
//!
//! With live glass on (Settings › Appearance, backdrop.rs) the glass bends
//! the real screen behind the bar instead, apps included; this image stays
//! underneath, for any edge the screen copy doesn't reach.

use std::time::UNIX_EPOCH;

use base64::Engine;
use serde::Serialize;
use windows::{
    core::{w, BOOL},
    Win32::{
        Foundation::{HWND, LPARAM, RECT},
        System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ},
        UI::WindowsAndMessaging::{
            EnumChildWindows, EnumWindows, FindWindowW, GetClassNameW, GetSystemMetrics, GetWindowRect,
            GetWindowThreadProcessId, IsWindowVisible, SystemParametersInfoW, SM_CXSCREEN, SM_CYSCREEN,
            SPI_GETDESKWALLPAPER, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
        },
    },
};

/// How Windows fits the image on the monitor.
#[derive(Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Fit {
    Fill,
    Fit,
    Stretch,
    Center,
    Tile,
    Span,
}

#[derive(Serialize)]
pub struct Info {
    /// Changes whenever the image or its fit changes; empty = no image
    /// (solid colour background).
    key: String,
    fit: Fit,
}

fn path() -> Option<String> {
    let mut buf = [0u16; 520];
    unsafe {
        SystemParametersInfoW(
            SPI_GETDESKWALLPAPER,
            buf.len() as u32,
            Some(buf.as_mut_ptr().cast()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .ok()?;
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let p = String::from_utf16_lossy(&buf[..len]);
    (!p.is_empty() && std::path::Path::new(&p).is_file()).then_some(p)
}

fn reg_str(name: windows::core::PCWSTR) -> Option<String> {
    let mut buf = [0u16; 64];
    let mut size = (buf.len() * 2) as u32;
    let err = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!("Control Panel\\Desktop"),
            name,
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    if err.is_err() {
        return None;
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    Some(String::from_utf16_lossy(&buf[..len]))
}

fn fit() -> Fit {
    let style = reg_str(w!("WallpaperStyle")).unwrap_or_default();
    let tile = reg_str(w!("TileWallpaper")).unwrap_or_default();
    match (style.trim(), tile.trim()) {
        ("0", "1") => Fit::Tile,
        ("0", _) => Fit::Center,
        ("2", _) => Fit::Stretch,
        ("6", _) => Fit::Fit,
        ("22", _) => Fit::Span,
        _ => Fit::Fill, // "10", and anything unknown
    }
}

// ------------------------------------------------------------- live wallpaper

fn pid(h: HWND) -> u32 {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
    pid
}

fn class(h: HWND) -> String {
    let mut buf = [0u16; 64];
    let n = unsafe { GetClassNameW(h, &mut buf) } as usize;
    String::from_utf16_lossy(&buf[..n.min(buf.len())])
}

/// Live wallpaper apps put their player window inside the desktop: straight
/// into Progman (Windows 11 24H2 and later) or into the WorkerW behind the
/// icons (earlier builds). A visible window there that isn't Explorer's own
/// and covers most of the screen is a wallpaper being played.
struct Search {
    host_pid: u32,
    min_area: i64,
    found: bool,
}

unsafe extern "system" fn check_child(h: HWND, l: LPARAM) -> BOOL {
    unsafe {
        let s = &mut *(l.0 as *mut Search);
        if IsWindowVisible(h).as_bool() && pid(h) != s.host_pid {
            let mut r = RECT::default();
            if GetWindowRect(h, &mut r).is_ok() {
                let area = (r.right - r.left) as i64 * (r.bottom - r.top) as i64;
                if area >= s.min_area {
                    s.found = true;
                    return false.into(); // stop
                }
            }
        }
        true.into()
    }
}

fn hosts_player(host: HWND, min_area: i64) -> bool {
    let mut s = Search { host_pid: pid(host), min_area, found: false };
    unsafe {
        let _ = EnumChildWindows(Some(host), Some(check_child), LPARAM(&mut s as *mut _ as isize));
    }
    s.found
}

unsafe extern "system" fn check_workerw(h: HWND, l: LPARAM) -> BOOL {
    unsafe {
        let s = &mut *(l.0 as *mut Search);
        if IsWindowVisible(h).as_bool() && class(h) == "WorkerW" && hosts_player(h, s.min_area) {
            s.found = true;
            return false.into();
        }
        true.into()
    }
}

/// Is a live wallpaper playing on the desktop?
pub fn live() -> bool {
    // Half the primary screen: a player, not a small desktop widget.
    let min_area = unsafe { GetSystemMetrics(SM_CXSCREEN) as i64 * GetSystemMetrics(SM_CYSCREEN) as i64 } / 2;
    if let Ok(progman) = unsafe { FindWindowW(w!("Progman"), None) } {
        if hosts_player(progman, min_area) {
            return true;
        }
    }
    let mut s = Search { host_pid: 0, min_area, found: false };
    unsafe {
        let _ = EnumWindows(Some(check_workerw), LPARAM(&mut s as *mut _ as isize));
    }
    s.found
}

/// Cheap: polled to notice a new wallpaper, or a live one starting/stopping.
/// While a live wallpaper plays the key is empty: no image, plain glass.
#[tauri::command]
pub fn wallpaper_info() -> Info {
    let fit = fit();
    if live() {
        return Info { key: String::new(), fit };
    }
    let key = path()
        .and_then(|p| {
            let modified = std::fs::metadata(&p).ok()?.modified().ok()?;
            let secs = modified.duration_since(UNIX_EPOCH).ok()?.as_millis();
            Some(format!("{p}|{secs}"))
        })
        .map(|k| format!("{k}|{}", fit as u8))
        .unwrap_or_default();
    Info { key, fit }
}

/// The image itself, as a data URL.
#[tauri::command]
pub fn wallpaper_image() -> Option<String> {
    let bytes = std::fs::read(path()?).ok()?;
    let mime = match bytes.get(..12)? {
        [0xFF, 0xD8, ..] => "image/jpeg",
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [b'B', b'M', ..] => "image/bmp",
        [b'G', b'I', b'F', ..] => "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P'] => "image/webp",
        _ => "image/jpeg",
    };
    Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

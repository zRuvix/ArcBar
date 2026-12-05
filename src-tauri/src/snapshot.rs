//! Last-seen snapshots of app windows, shown under the live preview.
//!
//! Many apps (Spotify and other Chromium/CEF apps, games…) stop drawing while
//! they are covered, so a live DWM thumbnail of them is empty. We keep a
//! small picture of each window taken the moment it loses focus — when it is
//! still fully drawn — and the preview shows it underneath the live picture:
//! an app that keeps drawing covers it, one that went to sleep shows its last
//! frame instead of an empty box. No per-app knowledge needed.

use std::{
    collections::HashMap,
    ffi::c_void,
    sync::{Mutex, OnceLock},
    thread,
};

use base64::Engine;
use windows::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Gdi::{
        CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC,
        SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        HALFTONE, SRCCOPY,
    },
    Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS},
    UI::WindowsAndMessaging::{GetWindowRect, IsIconic, IsWindow, IsWindowVisible, PW_RENDERFULLCONTENT},
};

/// Snapshot width in pixels (cards are ~240 CSS px wide, so this stays sharp
/// on high-DPI screens).
const WIDTH: i32 = 480;
/// Keep at most this many windows' snapshots.
const MAX: usize = 48;

fn cache() -> &'static Mutex<HashMap<isize, String>> {
    static C: OnceLock<Mutex<HashMap<isize, String>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

/// The latest snapshot of a window, as a PNG data URL.
pub fn get(hwnd: isize) -> Option<String> {
    cache().lock().unwrap().get(&hwnd).cloned()
}

/// Take a snapshot now (blocking) and cache it.
pub fn grab_now(hwnd: isize) -> Option<String> {
    let url = grab(hwnd)?;
    cache().lock().unwrap().insert(hwnd, url.clone());
    Some(url)
}

/// Take a snapshot of `hwnd` in the background (keeps the old one if the
/// window can't be captured right now, e.g. minimized or already blank).
pub fn capture(hwnd: isize) {
    thread::spawn(move || {
        if let Some(url) = grab(hwnd) {
            let mut c = cache().lock().unwrap();
            if c.len() >= MAX && !c.contains_key(&hwnd) {
                // Drop windows that no longer exist first, else any one.
                c.retain(|&h, _| unsafe { IsWindow(Some(HWND(h as *mut c_void))).as_bool() });
                if c.len() >= MAX {
                    if let Some(&k) = c.keys().next() {
                        c.remove(&k);
                    }
                }
            }
            c.insert(hwnd, url);
        }
    });
}

fn grab(raw: isize) -> Option<String> {
    let hwnd = HWND(raw as *mut c_void);
    unsafe {
        if !IsWindow(Some(hwnd)).as_bool() || !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return None;
        }
        let mut r = RECT::default();
        GetWindowRect(hwnd, &mut r).ok()?;
        let (w, h) = (r.right - r.left, r.bottom - r.top);
        if w < 40 || h < 40 {
            return None;
        }
        let (tw, th) = (WIDTH.min(w), (h as i64 * WIDTH.min(w) as i64 / w as i64) as i32);

        let screen = GetDC(None);
        let full_dc = CreateCompatibleDC(Some(screen));
        let full = CreateCompatibleBitmap(screen, w, h);
        let small_dc = CreateCompatibleDC(Some(screen));
        let small = CreateCompatibleBitmap(screen, tw, th);
        let old_full = SelectObject(full_dc, full.into());
        let old_small = SelectObject(small_dc, small.into());

        // Ask the window (via DWM) for its full content, even where covered.
        let ok = PrintWindow(hwnd, full_dc, PRINT_WINDOW_FLAGS(PW_RENDERFULLCONTENT)).as_bool();
        let mut px = vec![0u8; (tw * th * 4) as usize];
        let mut rows = 0;
        if ok {
            SetStretchBltMode(small_dc, HALFTONE);
            let _ = StretchBlt(small_dc, 0, 0, tw, th, Some(full_dc), 0, 0, w, h, SRCCOPY);
            let mut bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: tw,
                    biHeight: -th, // top-down
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            SelectObject(small_dc, old_small);
            rows = GetDIBits(small_dc, small, 0, th as u32, Some(px.as_mut_ptr() as *mut c_void), &mut bmi, DIB_RGB_COLORS);
        } else {
            SelectObject(small_dc, old_small);
        }
        SelectObject(full_dc, old_full);
        let _ = DeleteObject(full.into());
        let _ = DeleteObject(small.into());
        let _ = DeleteDC(full_dc);
        let _ = DeleteDC(small_dc);
        ReleaseDC(None, screen);
        if rows == 0 {
            return None;
        }

        // BGRA -> opaque RGBA; skip pictures that came back (almost) all black —
        // the app had already stopped drawing, keep the older snapshot.
        let mut dark = 0usize;
        for p in px.chunks_exact_mut(4) {
            p.swap(0, 2);
            p[3] = 255;
            if p[0] < 8 && p[1] < 8 && p[2] < 8 {
                dark += 1;
            }
        }
        if dark * 100 / (tw * th) as usize > 97 {
            return None;
        }

        let mut out = Vec::new();
        let mut enc = png::Encoder::new(&mut out, tw as u32, th as u32);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Fast);
        enc.write_header().ok()?.write_image_data(&px).ok()?;
        Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(out)))
    }
}


//! Window previews: hover an app on the bar and live thumbnails of its windows
//! rise out of the bar, like the Windows taskbar.
//!
//! The popup is a small frosted webview that lays out one card per window
//! (title, close button, an empty box for the picture). Windows then draws a
//! live copy of each app window into those boxes with DWM thumbnails, the same
//! mechanism the real taskbar uses: video and scrolling stay live, at no cost
//! to us. DWM draws on top of the page, so the entrance/exit motion of the
//! pictures is animated here, frame by frame, in step with the page's CSS.
//!
//! Apps that stop drawing while they are hidden behind other windows
//! (Chromium and Electron apps: Discord, VS Code, browsers, …) would give a
//! blank picture. They watch for the Windows taskbar's own preview window —
//! class `TaskListThumbnailWnd` — and keep drawing while it is on screen, so
//! we show an invisible window of that class whenever our preview is open:
//! the same signal the real taskbar sends.

use std::{
    ffi::c_void,
    sync::{
        atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use windows::core::w;
use windows::Win32::{
    Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM},
    System::LibraryLoader::GetModuleHandleW,
    Graphics::Dwm::{
        DwmRegisterThumbnail, DwmUnregisterThumbnail, DwmUpdateThumbnailProperties,
        DWM_THUMBNAIL_PROPERTIES, DWM_TNP_OPACITY, DWM_TNP_RECTDESTINATION,
        DWM_TNP_SOURCECLIENTAREAONLY, DWM_TNP_VISIBLE,
    },
    UI::WindowsAndMessaging::{
        GetClientRect, GetWindowPlacement, GetWindowTextLengthW, GetWindowTextW, IsIconic,
        CreateWindowExW, DefWindowProcW, IsWindow, RegisterClassW, SetLayeredWindowAttributes,
        SetWindowPos, LWA_ALPHA, WINDOW_EX_STYLE, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP, ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOSIZE,
        SWP_NOZORDER, WINDOWPLACEMENT,
    },
};

use crate::apps;
use crate::panels::popup;

/// One card, sent to the page.
#[derive(Serialize, Clone)]
pub struct Item {
    hwnd: isize,
    title: String,
    /// Width / height of the window, for the picture's box.
    aspect: f64,
    /// Last-seen picture, shown under the live one (snapshot.rs).
    snapshot: Option<String>,
}

#[derive(Serialize, Clone)]
struct Show {
    seq: u64,
    icon: Option<String>,
    items: Vec<Item>,
    /// Already open for another app: slide over instead of rising again.
    switching: bool,
    /// Direction of the slide: 1 = to the right, -1 = to the left.
    dir: i8,
}

/// A fresh snapshot for a card that is already showing.
#[derive(Serialize, Clone)]
struct Snap {
    seq: u64,
    hwnd: isize,
    url: String,
}

/// Where the page put a window's picture (CSS px, page coordinates).
#[derive(Deserialize)]
pub struct ThumbRect {
    hwnd: isize,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

struct State {
    /// Bumped on every open / hide; stale callbacks and animations compare it.
    seq: u64,
    thumbs: Vec<(isize, RECT)>,
    anchor: (f64, f64),
}

static STATE: Mutex<State> = Mutex::new(State { seq: 0, thumbs: Vec::new(), anchor: (0.0, 0.0) });
/// Bumped on every hover / leave; a pending hide only runs if it is still current.
static HIDE_GEN: AtomicU64 = AtomicU64::new(0);
static POINTER_INSIDE: AtomicBool = AtomicBool::new(false);
static VISIBLE: AtomicBool = AtomicBool::new(false);
/// The invisible `TaskListThumbnailWnd` that wakes sleeping apps (see top).
static SIGNAL: AtomicIsize = AtomicIsize::new(0);

const LABEL: &str = "preview";
/// How long the pointer may be off both the app and the preview before it closes.
const LEAVE_DELAY: Duration = Duration::from_millis(260);
/// Entrance: each picture rises and fades in over IN_MS, the next one STAGGER_MS later.
const IN_MS: f64 = 260.0;
const STAGGER_MS: f64 = 45.0;
const OUT_MS: f64 = 110.0;
/// Distance (logical px) the pictures travel out of the bar.
const RISE: f64 = 10.0;
/// Switching apps: the panel glides over SLIDE_MS; new content drifts SHIFT px.
const SLIDE_MS: f64 = 220.0;
const SHIFT: f64 = 14.0;
const SWITCH_STAGGER_MS: f64 = 25.0;

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    use tauri::window::{Effect, EffectsBuilder};
    tauri::WebviewWindowBuilder::new(app, LABEL, tauri::WebviewUrl::App("index.html".into()))
        .additional_browser_args(crate::panels::window::BROWSER_ARGS)
        .title("Arcbar preview")
        .inner_size(240.0, 160.0)
        .visible(false)
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .focused(false)
        .focusable(false) // hovering never takes focus from the app you're in
        .theme(Some(tauri::Theme::Dark))
        .effects(EffectsBuilder::new().effect(Effect::Acrylic).build())
        .disable_drag_drop_handler()
        .build()?;
    Ok(())
}

/// A 1×1, fully transparent, click-through window of the taskbar preview's
/// class. Made on the main thread so it lives with the app's message loop.
pub(crate) fn create_signal_window() {
    unsafe extern "system" fn proc(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        unsafe { DefWindowProcW(h, m, w, l) }
    }
    unsafe {
        let Ok(module) = GetModuleHandleW(None) else { return };
        let class = WNDCLASSW {
            lpfnWndProc: Some(proc),
            hInstance: module.into(),
            lpszClassName: w!("TaskListThumbnailWnd"),
            ..Default::default()
        };
        RegisterClassW(&class);
        let ex = WINDOW_EX_STYLE(
            WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0 | WS_EX_LAYERED.0 | WS_EX_TRANSPARENT.0,
        );
        let Ok(h) = CreateWindowExW(
            ex,
            w!("TaskListThumbnailWnd"),
            w!(""),
            WS_POPUP,
            0,
            0,
            1,
            1,
            None,
            None,
            Some(module.into()),
            None,
        ) else {
            return;
        };
        let _ = SetLayeredWindowAttributes(h, COLORREF(0), 0, LWA_ALPHA);
        SIGNAL.store(h.0 as isize, Ordering::SeqCst);
    }
}

/// Show / hide the signal window (fires the shell event apps listen for).
fn signal(on: bool) {
    let h = SIGNAL.load(Ordering::SeqCst);
    if h == 0 {
        return;
    }
    unsafe {
        let _ = ShowWindow(hwnd(h), if on { SW_SHOWNOACTIVATE } else { SW_HIDE });
    }
}

/// Hovered an app with open windows: (re)fill the preview for it. The page
/// lays the cards out and calls `fit`, which shows the window.
pub fn open(app: &AppHandle, windows: Vec<isize>, path: String) {
    HIDE_GEN.fetch_add(1, Ordering::SeqCst); // cancel a pending hide
    let items: Vec<Item> = windows
        .into_iter()
        .filter(|&h| unsafe { IsWindow(Some(hwnd(h))).as_bool() })
        .map(|h| Item { hwnd: h, title: title(h), aspect: aspect(h), snapshot: crate::apps::snapshot::get(h) })
        .collect();
    if items.is_empty() {
        return;
    }
    let Ok(cursor) = app.cursor_position() else { return };
    let switching = VISIBLE.load(Ordering::SeqCst);
    let (seq, dir) = {
        let mut s = STATE.lock().unwrap();
        s.seq += 1;
        let dir = if cursor.x >= s.anchor.0 { 1 } else { -1 };
        s.anchor = (cursor.x, cursor.y);
        (s.seq, dir)
    };
    // Wake apps that sleep while covered, so their picture has content by the
    // time the preview appears.
    signal(true);
    let icon = apps::icon(&path);
    if STATE.lock().unwrap().seq == seq {
        popup::send(app, LABEL, "preview-show", Show { seq, icon, items, switching, dir });
    }
}

/// The page laid out `seq`: size and place the window, then put the live
/// pictures in their boxes (animated in when `animate`).
pub fn fit(app: &AppHandle, seq: u64, width: f64, height: f64, rects: Vec<ThumbRect>, animate: bool, dir: i8) {
    let Some(w) = app.get_webview_window(LABEL) else { return };
    let anchor = {
        let s = STATE.lock().unwrap();
        if s.seq != seq {
            return; // superseded by a newer hover
        }
        s.anchor
    };
    let scale = w.scale_factor().unwrap_or(1.0);
    let Ok(dest) = w.hwnd() else { return };
    let dest = HWND(dest.0 as _);
    let switching = animate && VISIBLE.load(Ordering::SeqCst);
    if switching {
        // Glide from the previous app to this one, keeping the panel centred
        // on where it was so the size change doesn't jump.
        let old = w.outer_position().ok().zip(w.outer_size().ok());
        let _ = w.set_size(tauri::LogicalSize::new(width, height));
        let (tx, ty) = crate::panels::window::popup_origin(app, &w, anchor, width, height);
        let from_x = old
            .map(|(p, s)| p.x + s.width as i32 / 2 - (width * scale).round() as i32 / 2)
            .unwrap_or(tx);
        slide(seq, dest, (from_x, ty), (tx, ty));
    } else {
        crate::panels::window::place_popup(app, &w, anchor, width, height);
    }

    // Swap the old pictures for new ones.
    let mut thumbs = Vec::new();
    unsafe {
        for r in &rects {
            let Ok(id) = DwmRegisterThumbnail(dest, hwnd(r.hwnd)) else { continue };
            let rect = RECT {
                left: (r.x * scale).round() as i32,
                top: (r.y * scale).round() as i32,
                right: ((r.x + r.w) * scale).round() as i32,
                bottom: ((r.y + r.h) * scale).round() as i32,
            };
            update(id, rect, if animate { 0 } else { 255 });
            thumbs.push((id, rect));
        }
    }
    let old = std::mem::replace(&mut STATE.lock().unwrap().thumbs, thumbs.clone());
    unregister(&old);

    if !VISIBLE.swap(true, Ordering::SeqCst) {
        unsafe {
            let _ = ShowWindow(dest, SW_SHOWNOACTIVATE);
        }
        crate::bar::appbar::raise_topmost(&w);
    }
    if switching {
        // New pictures drift in from the side we came from.
        animate_in(seq, thumbs, (-(dir as f64) * SHIFT * scale, 0.0), 0.97, SWITCH_STAGGER_MS);
    } else if animate {
        // Rise out of the bar: up when it's docked at the bottom, down at the top.
        let up = if bar_below(app, anchor) { 1.0 } else { -1.0 };
        animate_in(seq, thumbs, (0.0, RISE * scale * up), 0.92, STAGGER_MS);
    }
    if animate {
        // The page is subscribed and has laid out this hover. Refresh its
        // cached fallback pictures without spending time on abandoned hovers.
        let app = app.clone();
        thread::spawn(move || {
            for rect in rects {
                if STATE.lock().unwrap().seq != seq {
                    return;
                }
                if let Some(url) = crate::apps::snapshot::grab_now(rect.hwnd) {
                    let _ = app.emit_to(LABEL, "preview-snapshot", Snap { seq, hwnd: rect.hwnd, url });
                }
            }
        });
    }
}

/// Pointer left the app tile or the preview: close after a short grace period,
/// unless it comes back (onto the preview, or another app) first.
pub fn leave(app: &AppHandle) {
    let ticket = HIDE_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(LEAVE_DELAY);
        if HIDE_GEN.load(Ordering::SeqCst) == ticket && !POINTER_INSIDE.load(Ordering::SeqCst) {
            hide(&app, true);
        }
    });
}

pub fn pointer(app: &AppHandle, inside: bool) {
    POINTER_INSIDE.store(inside, Ordering::SeqCst);
    if inside {
        HIDE_GEN.fetch_add(1, Ordering::SeqCst);
    } else {
        leave(app);
    }
}

/// Close the preview. `fade` lets the pictures and cards fade out first.
pub fn hide(app: &AppHandle, fade: bool) {
    HIDE_GEN.fetch_add(1, Ordering::SeqCst);
    POINTER_INSIDE.store(false, Ordering::SeqCst);
    if !VISIBLE.load(Ordering::SeqCst) {
        // Closed before it appeared: invalidate the pending layout, stop waking apps.
        STATE.lock().unwrap().seq += 1;
        popup::cancel(LABEL);
        let _ = app.emit("preview-closed", ());
        signal(false);
        return;
    }
    let seq = {
        let mut s = STATE.lock().unwrap();
        s.seq += 1;
        s.seq
    };
    let _ = app.emit_to(LABEL, "preview-hide", ());
    let _ = app.emit("preview-closed", ());
    let app = app.clone();
    let finish = move || {
        // A new hover may have reopened it while we faded.
        if STATE.lock().unwrap().seq != seq {
            return;
        }
        let old = std::mem::take(&mut STATE.lock().unwrap().thumbs);
        unregister(&old);
        if let Some(w) = app.get_webview_window(LABEL) {
            if let Ok(h) = w.hwnd() {
                unsafe {
                    let _ = ShowWindow(HWND(h.0 as _), SW_HIDE);
                }
            }
        }
        signal(false);
        VISIBLE.store(false, Ordering::SeqCst);
    };
    if fade {
        let thumbs = STATE.lock().unwrap().thumbs.clone();
        thread::spawn(move || {
            let start = Instant::now();
            loop {
                let t = (start.elapsed().as_secs_f64() * 1000.0 / OUT_MS).min(1.0);
                for &(id, rect) in &thumbs {
                    update(id, rect, ((1.0 - t) * 255.0) as u8);
                }
                if t >= 1.0 {
                    break;
                }
                thread::sleep(Duration::from_millis(8));
            }
            finish();
        });
    } else {
        finish();
    }
}

// ---------------------------------------------------------------- helpers

fn hwnd(h: isize) -> HWND {
    HWND(h as *mut c_void)
}

fn update(id: isize, rect: RECT, opacity: u8) {
    let props = DWM_THUMBNAIL_PROPERTIES {
        dwFlags: DWM_TNP_RECTDESTINATION | DWM_TNP_OPACITY | DWM_TNP_VISIBLE | DWM_TNP_SOURCECLIENTAREAONLY,
        rcDestination: rect,
        opacity,
        fVisible: true.into(),
        fSourceClientAreaOnly: false.into(),
        ..Default::default()
    };
    unsafe {
        let _ = DwmUpdateThumbnailProperties(id, &props);
    }
}

fn unregister(thumbs: &[(isize, RECT)]) {
    for &(id, _) in thumbs {
        unsafe {
            let _ = DwmUnregisterThumbnail(id);
        }
    }
}

/// Each picture moves in from `offset` px, grows from `from_scale` and fades
/// in, one after another (`stagger` ms apart) — the same curve the page uses
/// for the cards (ease-out-cubic ≈ cubic-bezier(0.22, 1, 0.36, 1)).
fn animate_in(seq: u64, thumbs: Vec<(isize, RECT)>, offset: (f64, f64), from_scale: f64, stagger: f64) {
    thread::spawn(move || {
        let start = Instant::now();
        let total = IN_MS + stagger * thumbs.len().saturating_sub(1) as f64;
        loop {
            if STATE.lock().unwrap().seq != seq {
                return; // replaced or closed
            }
            let ms = start.elapsed().as_secs_f64() * 1000.0;
            for (i, &(id, r)) in thumbs.iter().enumerate() {
                let t = ((ms - i as f64 * stagger) / IN_MS).clamp(0.0, 1.0);
                let e = 1.0 - (1.0 - t).powi(3);
                let s = from_scale + (1.0 - from_scale) * e;
                let (cx, cy) = ((r.left + r.right) as f64 / 2.0, (r.top + r.bottom) as f64 / 2.0);
                let (hw, hh) = ((r.right - r.left) as f64 * s / 2.0, (r.bottom - r.top) as f64 * s / 2.0);
                let (dx, dy) = (offset.0 * (1.0 - e), offset.1 * (1.0 - e));
                let rect = RECT {
                    left: (cx - hw + dx).round() as i32,
                    top: (cy - hh + dy).round() as i32,
                    right: (cx + hw + dx).round() as i32,
                    bottom: (cy + hh + dy).round() as i32,
                };
                update(id, rect, (e * 255.0).round() as u8);
            }
            if ms >= total {
                break;
            }
            thread::sleep(Duration::from_millis(7));
        }
    });
}

/// Move the preview window from `from` to `to` (physical px) with ease-out.
fn slide(seq: u64, dest: HWND, from: (i32, i32), to: (i32, i32)) {
    let raw = dest.0 as isize;
    thread::spawn(move || {
        let dest = hwnd(raw);
        let start = Instant::now();
        loop {
            if STATE.lock().unwrap().seq != seq {
                return; // another switch took over from here
            }
            let t = (start.elapsed().as_secs_f64() * 1000.0 / SLIDE_MS).min(1.0);
            let e = 1.0 - (1.0 - t).powi(3);
            let x = from.0 as f64 + (to.0 - from.0) as f64 * e;
            let y = from.1 as f64 + (to.1 - from.1) as f64 * e;
            unsafe {
                let _ = SetWindowPos(
                    dest,
                    None,
                    x.round() as i32,
                    y.round() as i32,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
            if t >= 1.0 {
                break;
            }
            thread::sleep(Duration::from_millis(7));
        }
    });
}

/// Is the bar (where the anchor is) in the lower half of its monitor?
fn bar_below(app: &AppHandle, (x, y): (f64, f64)) -> bool {
    app.monitor_from_point(x, y)
        .ok()
        .flatten()
        .map(|m| y > m.position().y as f64 + m.size().height as f64 / 2.0)
        .unwrap_or(true)
}

fn title(h: isize) -> String {
    unsafe {
        let len = GetWindowTextLengthW(hwnd(h));
        let mut buf = vec![0u16; len as usize + 1];
        let n = GetWindowTextW(hwnd(h), &mut buf);
        String::from_utf16_lossy(&buf[..n as usize])
    }
}

/// Shape of the window: its client area, or its restored size if minimized.
fn aspect(h: isize) -> f64 {
    unsafe {
        let mut r = RECT::default();
        if IsIconic(hwnd(h)).as_bool() {
            let mut wp = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
            if GetWindowPlacement(hwnd(h), &mut wp).is_ok() {
                r = wp.rcNormalPosition;
            }
        } else {
            let _ = GetClientRect(hwnd(h), &mut r);
        }
        let (w, ht) = ((r.right - r.left) as f64, (r.bottom - r.top) as f64);
        if w > 0.0 && ht > 0.0 { (w / ht).clamp(0.5, 2.6) } else { 16.0 / 10.0 }
    }
}

#[tauri::command]
pub(crate) async fn preview_open(app: AppHandle, windows: Vec<isize>, path: String) {
    open(&app, windows, path);
}

#[tauri::command]
pub(crate) async fn preview_fit(
    app: AppHandle,
    seq: u64,
    width: f64,
    height: f64,
    thumbs: Vec<ThumbRect>,
    animate: bool,
    dir: i8,
) {
    fit(&app, seq, width, height, thumbs, animate, dir);
}

#[tauri::command]
pub(crate) fn preview_leave(app: AppHandle) {
    leave(&app);
}

#[tauri::command]
pub(crate) fn preview_pointer(app: AppHandle, inside: bool) {
    pointer(&app, inside);
}

#[tauri::command]
pub(crate) fn preview_hide(app: AppHandle) {
    hide(&app, false);
}

/// Clicked a window's picture: close the preview and bring that window up.
#[tauri::command]
pub(crate) fn preview_activate(app: AppHandle, hwnd: isize) {
    hide(&app, false);
    apps::activate(hwnd);
}

#[tauri::command]
pub(crate) fn preview_close_window(hwnd: isize) {
    apps::close_windows(&[hwnd]);
}

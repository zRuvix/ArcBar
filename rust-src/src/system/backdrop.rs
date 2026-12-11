//! What's really behind the bar, for its liquid glass (Settings › Appearance ›
//! Live glass).
//!
//! A transparent WebView can't see what's behind its window, so the glass
//! normally bends a copy of the wallpaper (wallpaper.rs). That's wrong as soon
//! as a window slides under the bar. With live glass on, the bar is hidden
//! from screen capture (so it never sees itself), and Desktop Duplication
//! hands us the screen whenever it changes: if the change touches the strip
//! behind the glass, that strip is copied out (up to `MAX_FPS` times a
//! second) and pushed to the page as raw pixels, through a channel, the
//! moment it's read. A still screen costs nothing.
//!
//! The bar is left out of the picture, but Windows still reports its area as
//! changed whenever the bar repaints (an animation, a new picture). So each
//! copy is compared, straight from the GPU's copy, with the last one: if
//! nothing behind the bar moved, nothing is sent. That check is cheap enough
//! to run on every frame, so a real change goes out on the very next one.
//!
//! The price of hiding the bar from capture: while live glass is on, it's also
//! missing from screenshots, recordings and screen sharing. That's why it's a
//! setting.

use std::{
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    WebviewWindow,
};
use windows::{
    core::Interface,
    Win32::{
        Foundation::{HMODULE, HWND, RECT},
        Graphics::{
            Direct3D::{D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL_10_0, D3D_FEATURE_LEVEL_11_0},
            Direct3D11::{
                D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_BOX,
                D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ,
                D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
            },
            Dxgi::{
                Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_MODE_ROTATION_IDENTITY, DXGI_MODE_ROTATION_UNSPECIFIED, DXGI_SAMPLE_DESC},
                CreateDXGIFactory1, IDXGIAdapter, IDXGIFactory1, IDXGIOutput1, IDXGIOutput5, IDXGIOutputDuplication,
                IDXGIResource, DXGI_ERROR_WAIT_TIMEOUT, DXGI_OUTDUPL_FRAME_INFO, DXGI_OUTDUPL_MOVE_RECT,
            },
        },
        UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE},
    },
};

/// Fastest the glass follows what's behind it.
const MAX_FPS: u64 = 60;

/// A rectangle on screen, in physical pixels.
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Area {
    fn right(&self) -> i32 {
        self.x + self.w
    }
    fn bottom(&self) -> i32 {
        self.y + self.h
    }
    fn touches(&self, r: &RECT) -> bool {
        r.left < self.right() && r.right > self.x && r.top < self.bottom() && r.bottom > self.y
    }
}

struct Watch {
    /// Where the page wants the screen copied from; bumped `wanted_gen` on change.
    wanted: Arc<Mutex<Area>>,
    wanted_gen: Arc<AtomicU64>,
    stop: Arc<AtomicBool>,
    /// Where pictures go: the page's channel (replaced by each watch call).
    to_page: Arc<Mutex<Channel<InvokeResponseBody>>>,
}

static WATCH: Mutex<Option<Watch>> = Mutex::new(None);
/// A picture has gone to the page since live glass started (logged once).
static HANDED: AtomicBool = AtomicBool::new(false);
/// A picture is with the page and not yet drawn (see `follow`).
static IN_FLIGHT: AtomicBool = AtomicBool::new(false);

fn hwnd_of(window: &WebviewWindow) -> Option<HWND> {
    window.hwnd().ok().map(|raw| HWND(raw.0 as _))
}

/// Start (or retarget) live glass for the bar: copy `area` of the screen
/// whenever what's there changes, and send each picture down `frames`: the
/// area it shows as four little-endian i32s (x, y, w, h), then its pixels,
/// BGRA as the screen has them, row after row. False if this Windows can't hide the bar from capture
/// (before Windows 10 2004): then the page keeps the wallpaper.
#[tauri::command]
pub fn backdrop_watch(window: WebviewWindow, x: i32, y: i32, w: i32, h: i32, frames: Channel<InvokeResponseBody>) -> bool {
    if window.label() != "bar" || w <= 0 || h <= 0 {
        return false;
    }
    let Some(hwnd) = hwnd_of(&window) else { return false };
    // Never capture ourselves: hidden from capture first, or nothing at all.
    if unsafe { SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) }.is_err() {
        return false;
    }
    let area = Area { x, y, w, h };
    let mut watch = WATCH.lock().unwrap();
    if let Some(running) = watch.as_ref() {
        // The page listens on this channel now; whatever was on the old one
        // is gone, so don't wait for it to be drawn.
        *running.to_page.lock().unwrap() = frames;
        IN_FLIGHT.store(false, Ordering::SeqCst);
        let mut wanted = running.wanted.lock().unwrap();
        if *wanted != area {
            *wanted = area;
            running.wanted_gen.fetch_add(1, Ordering::SeqCst);
        }
        return true;
    }
    HANDED.store(false, Ordering::SeqCst);
    let running = Watch {
        wanted: Arc::new(Mutex::new(area)),
        wanted_gen: Arc::new(AtomicU64::new(1)),
        stop: Arc::new(AtomicBool::new(false)),
        to_page: Arc::new(Mutex::new(frames)),
    };
    let (wanted, wanted_gen, stop, to_page) =
        (running.wanted.clone(), running.wanted_gen.clone(), running.stop.clone(), running.to_page.clone());
    thread::Builder::new()
        .name("arcbar-backdrop".into())
        .spawn(move || follow(to_page, wanted, wanted_gen, stop))
        .ok();
    *watch = Some(running);
    true
}

/// The page has drawn the last picture: the next may come.
#[tauri::command]
pub fn backdrop_ack() {
    IN_FLIGHT.store(false, Ordering::SeqCst);
}

/// Stop live glass: the bar shows in captures again.
#[tauri::command]
pub fn backdrop_stop(window: WebviewWindow) {
    if let Some(running) = WATCH.lock().unwrap().take() {
        running.stop.store(true, Ordering::SeqCst);
    }
    if let Some(hwnd) = hwnd_of(&window) {
        let _ = unsafe { SetWindowDisplayAffinity(hwnd, WDA_NONE) };
    }
}

/// One monitor's duplication, set up for one area of it.
struct Grab {
    dup: IDXGIOutputDuplication,
    context: ID3D11DeviceContext,
    staging: ID3D11Texture2D,
    /// The monitor's top-left on screen.
    origin: (i32, i32),
    /// The area, clipped to the monitor, in screen pixels.
    area: Area,
    /// The last copy read, as the screen has it (BGRA, rows tight), to tell
    /// a real change from the bar repainting itself.
    last: Vec<u8>,
}

fn follow(to_page: Arc<Mutex<Channel<InvokeResponseBody>>>, wanted: Arc<Mutex<Area>>, wanted_gen: Arc<AtomicU64>, stop: Arc<AtomicBool>) {
    let frame_gap = Duration::from_micros(1_000_000 / MAX_FPS);
    let mut grab: Option<Grab> = None;
    let mut grab_gen = 0;
    // A newly opened duplication's first picture is sent whatever changed.
    let mut fresh = false;
    // The latest copy differs from what the page has, and isn't sent yet.
    let mut unsent = false;
    let mut sent_at = Instant::now();
    let mut last_look = Instant::now() - frame_gap;
    let mut failures = 0u32;
    while !stop.load(Ordering::SeqCst) {
        let asked = wanted_gen.load(Ordering::SeqCst);
        if grab.is_none() || asked != grab_gen {
            // A fresh duplication hands over the whole screen at once, so a
            // new area gets its picture even if nothing on screen moves.
            grab = None;
            let area = *wanted.lock().unwrap();
            match open(area) {
                Some(g) => {
                    if failures > 0 || grab_gen == 0 {
                        let a = g.area;
                        eprintln!("[arcbar] live glass: following {}×{} px at ({}, {})", a.w, a.h, a.x, a.y);
                    }
                    grab = Some(g);
                    grab_gen = asked;
                    fresh = true;
                    failures = 0;
                    IN_FLIGHT.store(false, Ordering::SeqCst);
                }
                None => {
                    if failures == 0 {
                        eprintln!("[arcbar] live glass: can't copy the screen right now; trying again");
                    }
                    // Locked screen, a UAC prompt, a display change, a rotated
                    // monitor: try again, more slowly each time.
                    failures = (failures + 1).min(8);
                    thread::sleep(Duration::from_millis(250 * failures as u64));
                    continue;
                }
            }
        }
        let since = last_look.elapsed();
        if since < frame_gap {
            thread::sleep(frame_gap - since);
        }
        let g = grab.as_mut().unwrap();
        let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
        let mut resource: Option<IDXGIResource> = None;
        // With a picture waiting for the page, wake often to hand it over.
        let wait = if unsent { 8 } else { 250 };
        match unsafe { g.dup.AcquireNextFrame(wait, &mut info, &mut resource) } {
            Ok(()) => {
                if fresh || (info.LastPresentTime != 0 && touched(g, &info)) {
                    last_look = Instant::now();
                    if let Some(r) = resource {
                        if copy_out(g, &r, fresh) {
                            unsent = true;
                            fresh = false;
                        }
                    }
                }
                unsafe {
                    let _ = g.dup.ReleaseFrame();
                }
            }
            Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => {}
            Err(_) => {
                // Access lost (mode change, secure desktop…): start over.
                grab = None;
                continue;
            }
        }
        // One picture at a time: the next goes once the page has drawn the
        // last (`backdrop_ack`), so pictures never queue up behind a busy page
        // and the glass is at most one picture behind. Copies made meanwhile
        // only replace the one waiting. (No answer in half a second: the page
        // reloaded or missed it; send anyway.)
        let ready = !IN_FLIGHT.load(Ordering::SeqCst) || sent_at.elapsed() > Duration::from_millis(500);
        if unsent && ready {
            let sent = to_page.lock().unwrap().send(InvokeResponseBody::Raw(frame(g.area, &g.last))).is_ok();
            unsent = false;
            if sent {
                IN_FLIGHT.store(true, Ordering::SeqCst);
                sent_at = Instant::now();
                if !HANDED.swap(true, Ordering::SeqCst) {
                    eprintln!("[arcbar] live glass: the bar has its first picture of what's behind it");
                }
            }
        }
    }
}

/// Set up Desktop Duplication on the monitor holding `area`.
fn open(area: Area) -> Option<Grab> {
    // SAFETY: Direct3D/DXGI calls on objects this thread made and owns.
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1().ok()?;
        let (cx, cy) = (area.x + area.w / 2, area.y + area.h / 2);
        let mut a = 0;
        while let Ok(adapter) = factory.EnumAdapters1(a) {
            a += 1;
            let mut o = 0;
            while let Ok(output) = adapter.EnumOutputs(o) {
                o += 1;
                let Ok(desc) = output.GetDesc() else { continue };
                let r = desc.DesktopCoordinates;
                if !desc.AttachedToDesktop.as_bool() || cx < r.left || cx >= r.right || cy < r.top || cy >= r.bottom {
                    continue;
                }
                if desc.Rotation != DXGI_MODE_ROTATION_IDENTITY && desc.Rotation != DXGI_MODE_ROTATION_UNSPECIFIED {
                    return None; // rotated monitors aren't handled: the wallpaper stays
                }
                let clip = {
                    let x = area.x.max(r.left);
                    let y = area.y.max(r.top);
                    Area { x, y, w: area.right().min(r.right) - x, h: area.bottom().min(r.bottom) - y }
                };
                if clip.w <= 0 || clip.h <= 0 {
                    return None;
                }
                let mut device: Option<ID3D11Device> = None;
                let mut context: Option<ID3D11DeviceContext> = None;
                D3D11CreateDevice(
                    &adapter.cast::<IDXGIAdapter>().ok()?,
                    D3D_DRIVER_TYPE_UNKNOWN,
                    HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    Some(&[D3D_FEATURE_LEVEL_11_0, D3D_FEATURE_LEVEL_10_0]),
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut context),
                )
                .ok()?;
                let (device, context) = (device?, context?);
                // DuplicateOutput1 converts HDR desktops to 8-bit for us.
                let dup = match output.cast::<IDXGIOutput5>() {
                    Ok(o5) => o5.DuplicateOutput1(&device, 0, &[DXGI_FORMAT_B8G8R8A8_UNORM]).ok(),
                    Err(_) => None,
                }
                .or_else(|| output.cast::<IDXGIOutput1>().ok()?.DuplicateOutput(&device).ok())?;
                let staging_desc = D3D11_TEXTURE2D_DESC {
                    Width: clip.w as u32,
                    Height: clip.h as u32,
                    MipLevels: 1,
                    ArraySize: 1,
                    Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                    Usage: D3D11_USAGE_STAGING,
                    BindFlags: 0,
                    CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                    MiscFlags: 0,
                };
                let mut staging: Option<ID3D11Texture2D> = None;
                device.CreateTexture2D(&staging_desc, None, Some(&mut staging)).ok()?;
                return Some(Grab { dup, context, staging: staging?, origin: (r.left, r.top), area: clip, last: Vec::new() });
            }
        }
        None
    }
}

/// Whether this frame changed anything inside the area.
fn touched(g: &Grab, info: &DXGI_OUTDUPL_FRAME_INFO) -> bool {
    // SAFETY: Direct3D/DXGI calls on objects this thread made and owns.
    unsafe {
        if info.TotalMetadataBufferSize == 0 {
            return true;
        }
        // The area in the monitor's own coordinates, as the rects come.
        let area = Area { x: g.area.x - g.origin.0, y: g.area.y - g.origin.1, w: g.area.w, h: g.area.h };
        let size = info.TotalMetadataBufferSize;
        let mut moves = vec![DXGI_OUTDUPL_MOVE_RECT::default(); size as usize / std::mem::size_of::<DXGI_OUTDUPL_MOVE_RECT>() + 1];
        let mut used = 0u32;
        let bytes = (moves.len() * std::mem::size_of::<DXGI_OUTDUPL_MOVE_RECT>()) as u32;
        if g.dup.GetFrameMoveRects(bytes, moves.as_mut_ptr(), &mut used).is_err() {
            return true;
        }
        let moved = &moves[..used as usize / std::mem::size_of::<DXGI_OUTDUPL_MOVE_RECT>()];
        if moved.iter().any(|m| area.touches(&m.DestinationRect)) {
            return true;
        }
        let mut dirty = vec![RECT::default(); size as usize / std::mem::size_of::<RECT>() + 1];
        let bytes = (dirty.len() * std::mem::size_of::<RECT>()) as u32;
        if g.dup.GetFrameDirtyRects(bytes, dirty.as_mut_ptr(), &mut used).is_err() {
            return true;
        }
        dirty[..used as usize / std::mem::size_of::<RECT>()].iter().any(|r| area.touches(r))
    }
}

/// Copy the area out of the screen into `g.last`. False if it's just what
/// was read last time (unless `always`): then only the bar moved.
fn copy_out(g: &mut Grab, resource: &IDXGIResource, always: bool) -> bool {
    copy_area(g, resource, always).unwrap_or(false)
}

fn copy_area(g: &mut Grab, resource: &IDXGIResource, always: bool) -> Option<bool> {
    // SAFETY: Direct3D/DXGI calls on objects this thread made and owns; the
    // mapped rows are read only while mapped.
    unsafe {
        let screen: ID3D11Texture2D = resource.cast().ok()?;
        let (left, top) = ((g.area.x - g.origin.0) as u32, (g.area.y - g.origin.1) as u32);
        let region = D3D11_BOX {
            left,
            top,
            front: 0,
            right: left + g.area.w as u32,
            bottom: top + g.area.h as u32,
            back: 1,
        };
        g.context.CopySubresourceRegion(&g.staging, 0, 0, 0, 0, &screen, 0, Some(&region));
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        g.context.Map(&g.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).ok()?;
        let (w, h) = (g.area.w as usize, g.area.h as usize);
        let row = |y: usize| std::slice::from_raw_parts((mapped.pData as *const u8).add(y * mapped.RowPitch as usize), w * 4);
        // Same as last time? Then only the bar moved: nothing to send.
        let same = !always && g.last.len() == w * h * 4 && (0..h).all(|y| row(y) == &g.last[y * w * 4..(y + 1) * w * 4]);
        if same {
            g.context.Unmap(&g.staging, 0);
            return Some(false);
        }
        g.last.clear();
        g.last.reserve(w * h * 4);
        for y in 0..h {
            g.last.extend_from_slice(row(y));
        }
        g.context.Unmap(&g.staging, 0);
        Some(true)
    }
}

/// The page's picture: the area as four little-endian i32s, then the screen's
/// pixels exactly as read (BGRA). The page turns them into RGBA itself: a
/// whole pixel at a time in JavaScript, which is quicker than a byte loop
/// here, and leaves this side to bulk copies.
fn frame(area: Area, bgra: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(16 + bgra.len());
    for v in [area.x, area.y, area.w, area.h] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(bgra);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_carry_their_area_then_the_pixels() {
        let f = frame(Area { x: -2, y: 3, w: 1, h: 2 }, &[10, 20, 30, 0, 1, 2, 3, 4]);
        assert_eq!(&f[..4], &(-2i32).to_le_bytes());
        assert_eq!(&f[12..16], &2i32.to_le_bytes());
        assert_eq!(&f[16..], &[10, 20, 30, 0, 1, 2, 3, 4]);
    }

    #[test]
    fn areas_touch_only_when_they_overlap() {
        let a = Area { x: 10, y: 10, w: 20, h: 5 };
        assert!(a.touches(&RECT { left: 0, top: 0, right: 11, bottom: 11 }));
        assert!(!a.touches(&RECT { left: 30, top: 10, right: 40, bottom: 15 }));
        assert!(!a.touches(&RECT { left: 10, top: 15, right: 30, bottom: 20 }));
    }
}

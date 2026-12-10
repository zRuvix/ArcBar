//! What's really behind the bar, for its liquid glass (Settings › Appearance ›
//! Live glass).
//!
//! A transparent WebView can't see what's behind its window, so the glass
//! normally bends a copy of the wallpaper (wallpaper.rs). That's wrong as soon
//! as a window slides under the bar. With live glass on, the bar is hidden
//! from screen capture (so it never sees itself), and Desktop Duplication
//! hands us the screen whenever it changes: if the change touches the strip
//! behind the glass, that strip is copied out (at most `MAX_FPS` times a
//! second) and the page is told to fetch it. A still screen costs nothing.
//!
//! The bar is left out of the picture, but Windows still reports its area as
//! changed whenever the bar repaints, and every new picture repaints the
//! glass. So a copy that matches the last one sent is dropped, and while
//! copies keep matching (only the bar is moving: an animation, a new
//! picture), we look `QUIET_GAP` apart instead of every frame.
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
use tauri::{AppHandle, Emitter, WebviewWindow};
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
const MAX_FPS: u64 = 30;
/// How often to look while only the bar itself is changing (see `follow`).
const QUIET_GAP: Duration = Duration::from_millis(200);
/// Identical copies in a row before looking less often.
const QUIET_AFTER: u32 = 3;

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

/// Told to the page with each new picture: which part of the screen it shows.
#[derive(Serialize, Clone)]
struct Fresh {
    seq: u64,
    area: Area,
}

struct Watch {
    /// Where the page wants the screen copied from; bumped `wanted_gen` on change.
    wanted: Arc<Mutex<Area>>,
    wanted_gen: Arc<AtomicU64>,
    stop: Arc<AtomicBool>,
}

static WATCH: Mutex<Option<Watch>> = Mutex::new(None);
/// The latest picture, ready for the page: the area it shows as four
/// little-endian i32s (x, y, w, h), then a BMP file.
static PICTURE: Mutex<Option<Arc<Vec<u8>>>> = Mutex::new(None);
/// The bar has fetched a picture since live glass started (logged once).
static HANDED: AtomicBool = AtomicBool::new(false);

fn hwnd_of(window: &WebviewWindow) -> Option<HWND> {
    window.hwnd().ok().map(|raw| HWND(raw.0 as _))
}

/// Start (or retarget) live glass for the bar: copy `area` of the screen
/// whenever what's there changes. False if this Windows can't hide the bar
/// from capture (before Windows 10 2004): then the page keeps the wallpaper.
#[tauri::command]
pub fn backdrop_watch(app: AppHandle, window: WebviewWindow, x: i32, y: i32, w: i32, h: i32) -> bool {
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
    };
    let (wanted, wanted_gen, stop) = (running.wanted.clone(), running.wanted_gen.clone(), running.stop.clone());
    thread::Builder::new()
        .name("arcbar-backdrop".into())
        .spawn(move || follow(app, wanted, wanted_gen, stop))
        .ok();
    *watch = Some(running);
    true
}

/// Stop live glass: the bar shows in captures again.
#[tauri::command]
pub fn backdrop_stop(window: WebviewWindow) {
    if let Some(running) = WATCH.lock().unwrap().take() {
        running.stop.store(true, Ordering::SeqCst);
    }
    *PICTURE.lock().unwrap() = None;
    if let Some(hwnd) = hwnd_of(&window) {
        let _ = unsafe { SetWindowDisplayAffinity(hwnd, WDA_NONE) };
    }
}

/// The latest picture of what's behind the bar: its area (x, y, w, h as
/// little-endian i32s) then a BMP file; empty if there's none yet.
#[tauri::command]
pub fn backdrop_frame() -> tauri::ipc::Response {
    let picture = PICTURE.lock().unwrap().clone();
    if picture.is_some() && !HANDED.swap(true, Ordering::SeqCst) {
        eprintln!("[arcbar] live glass: the bar has its first picture of what's behind it");
    }
    tauri::ipc::Response::new(picture.map(|p| p.as_ref().clone()).unwrap_or_default())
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
}

fn follow(app: AppHandle, wanted: Arc<Mutex<Area>>, wanted_gen: Arc<AtomicU64>, stop: Arc<AtomicBool>) {
    let frame_gap = Duration::from_millis(1000 / MAX_FPS);
    let mut grab: Option<Grab> = None;
    let mut grab_gen = 0;
    // A newly opened duplication's first picture is sent whatever changed.
    let mut fresh = false;
    let mut seq = 0u64;
    let mut last_look = Instant::now() - frame_gap;
    // Copies in a row that matched the last picture sent.
    let mut same = 0u32;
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
        let gap = if same >= QUIET_AFTER { QUIET_GAP } else { frame_gap };
        let since = last_look.elapsed();
        if since < gap {
            thread::sleep(gap - since);
        }
        let g = grab.as_ref().unwrap();
        let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
        let mut resource: Option<IDXGIResource> = None;
        match unsafe { g.dup.AcquireNextFrame(250, &mut info, &mut resource) } {
            Ok(()) => {}
            Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => continue,
            Err(_) => {
                // Access lost (mode change, secure desktop…): start over.
                grab = None;
                continue;
            }
        }
        let changed = fresh || (info.LastPresentTime != 0 && touched(g, &info));
        let picture = if changed { resource.and_then(|r| copy_out(g, &r)) } else { None };
        if changed {
            last_look = Instant::now();
        }
        unsafe {
            let _ = g.dup.ReleaseFrame();
        }
        if let Some(bmp) = picture {
            let repeat = !fresh && PICTURE.lock().unwrap().as_deref().is_some_and(|last| *last == bmp);
            if repeat {
                same = same.saturating_add(1);
                continue;
            }
            same = 0;
            fresh = false;
            seq += 1;
            *PICTURE.lock().unwrap() = Some(Arc::new(bmp));
            let _ = app.emit_to("bar", "backdrop-frame", Fresh { seq, area: g.area });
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
                return Some(Grab { dup, context, staging: staging?, origin: (r.left, r.top), area: clip });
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

/// Copy the area out of the screen: its area, then a top-down 32-bit BMP.
fn copy_out(g: &Grab, resource: &IDXGIResource) -> Option<Vec<u8>> {
    // SAFETY: Direct3D/DXGI calls on objects this thread made and owns.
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
        let mut bmp = Vec::with_capacity(16 + 54 + w * h * 4);
        for v in [g.area.x, g.area.y, g.area.w, g.area.h] {
            bmp.extend_from_slice(&v.to_le_bytes());
        }
        bmp.extend_from_slice(&bmp_header(w as u32, h as u32));
        for row in 0..h {
            let line = std::slice::from_raw_parts((mapped.pData as *const u8).add(row * mapped.RowPitch as usize), w * 4);
            bmp.extend_from_slice(line);
        }
        g.context.Unmap(&g.staging, 0);
        // The screen's alpha byte is undefined: make every pixel opaque.
        let pixels = bmp.len() - w * h * 4;
        for px in bmp[pixels..].chunks_exact_mut(4) {
            px[3] = 255;
        }
        Some(bmp)
    }
}

/// BITMAPFILEHEADER + BITMAPINFOHEADER for a top-down 32-bit BGRA image.
fn bmp_header(w: u32, h: u32) -> Vec<u8> {
    let data = w * h * 4;
    let mut b = Vec::with_capacity(54);
    b.extend_from_slice(b"BM");
    b.extend_from_slice(&(54 + data).to_le_bytes());
    b.extend_from_slice(&[0; 4]);
    b.extend_from_slice(&54u32.to_le_bytes());
    b.extend_from_slice(&40u32.to_le_bytes());
    b.extend_from_slice(&(w as i32).to_le_bytes());
    b.extend_from_slice(&(-(h as i32)).to_le_bytes()); // negative: rows run top to bottom
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&32u16.to_le_bytes());
    b.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
    b.extend_from_slice(&data.to_le_bytes());
    b.extend_from_slice(&[0; 16]);
    b
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bmp_header_is_54_bytes_and_top_down() {
        let b = bmp_header(3, 2);
        assert_eq!(b.len(), 54);
        assert_eq!(&b[..2], b"BM");
        assert_eq!(u32::from_le_bytes(b[2..6].try_into().unwrap()), 54 + 24);
        assert_eq!(i32::from_le_bytes(b[22..26].try_into().unwrap()), -2);
    }

    #[test]
    fn areas_touch_only_when_they_overlap() {
        let a = Area { x: 10, y: 10, w: 20, h: 5 };
        assert!(a.touches(&RECT { left: 0, top: 0, right: 11, bottom: 11 }));
        assert!(!a.touches(&RECT { left: 30, top: 10, right: 40, bottom: 15 }));
        assert!(!a.touches(&RECT { left: 10, top: 15, right: 30, bottom: 20 }));
    }
}

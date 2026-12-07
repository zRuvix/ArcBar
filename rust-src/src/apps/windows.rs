//! Running apps (taskbar buttons): enumerate windows, group by executable,
//! extract real icons, and focus / minimize on click.

use std::{
    collections::HashMap,
    ffi::c_void,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, OnceLock,
    },
    time::{Duration, Instant},
};

use base64::Engine;
use serde::Serialize;
use windows::{
    core::{w, BOOL, PCWSTR, PWSTR},
    Win32::{
        Foundation::{
            CloseHandle, ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS, HANDLE, HWND, LPARAM,
            PROPERTYKEY, SIZE, WPARAM,
        },
        Graphics::{
            Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
            Gdi::{
                DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, HBITMAP,
                BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
            },
        },
        Storage::{
            FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW},
            Packaging::Appx::GetApplicationUserModelId,
        },
        System::Com::{
            CoInitializeEx, CoTaskMemFree, StructuredStorage::PropVariantToStringAlloc,
            COINIT_APARTMENTTHREADED,
        },
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, TerminateProcess, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
        },
        UI::{
            Input::KeyboardAndMouse::{
                SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
                KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_LWIN, VK_MENU,
            },
            Accessibility::{SetWinEventHook, HWINEVENTHOOK},
            Shell::{
                IShellItem, IShellItemImageFactory, PropertiesSystem::{
                    IPropertyStore, SHGetPropertyStoreForWindow,
                },
                SHCreateItemFromParsingName, SHDefExtractIconW, ShellExecuteW,
                SIGDN_NORMALDISPLAY, SIIGBF, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY,
            },
            WindowsAndMessaging::{
                DestroyIcon, EnumChildWindows, EnumWindows, GetForegroundWindow, GetIconInfo, GetWindow,
                GetWindowLongPtrW, GetWindowTextLengthW, GetWindowTextW,
                GetWindowThreadProcessId, IsIconic, IsWindowVisible, PostMessageW,
                SetForegroundWindow, ShowWindow, EVENT_SYSTEM_FOREGROUND, GWL_EXSTYLE,
                GW_OWNER, HICON, ICONINFO, SW_MINIMIZE, SW_RESTORE, SW_SHOWNORMAL,
                WINEVENT_OUTOFCONTEXT, WM_CLOSE, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
            },
        },
    },
};

#[derive(Serialize, Clone)]
pub struct AppEntry {
    /// Stable identity: the exe path (UWP apps: path + window, since they share a host exe).
    key: String,
    /// Executable path; also the key for `get_icon`.
    path: String,
    name: String,
    /// Window handles of this app, as numbers. Empty = pinned but not running.
    windows: Vec<isize>,
    active: bool,
    pinned: bool,
    /// UWP windows can't be pinned/launched by exe path.
    pinnable: bool,
    /// AppUserModelID: how Windows names the app in notifications, so a toast
    /// or badge can be matched to its icon here.
    aumid: Option<String>,
    /// Unread mentions and DMs the app reports, shown as a red badge with the
    /// count. Discord only for now: it writes the count into its window title.
    mentions: Option<u32>,
}

/// Last foreground window that wasn't the bar (clicking the bar steals focus).
static LAST_FOREGROUND: Mutex<isize> = Mutex::new(0);

/// Running (unpinned) apps keep the order they were first seen in, so focusing
/// an app never moves it. Apps drop out when they close; relaunching appends.
static ORDER: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// The whole row as you last arranged it by dragging (tile keys, lowercase).
/// Any tile, pinned or not, can sit anywhere; dragging never pins or unpins.
/// Kept while Arcbar runs; pins also save their order to settings.
static ROW: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// A drop on the bar: remember the row in its new order.
pub fn set_row(keys: Vec<String>) {
    *ROW.lock().unwrap() = keys.into_iter().map(|k| k.to_lowercase()).collect();
}

/// Lay `base` (pins, then running apps) out in your dragged order. Tiles you
/// haven't arranged go where they would anyway: an app that just opened at
/// the end, a new pin after the last pin.
fn arrange(base: Vec<AppEntry>) -> Vec<AppEntry> {
    let mut row = ROW.lock().unwrap();
    if row.is_empty() {
        return base;
    }
    let key = |a: &AppEntry| a.key.to_lowercase();
    // Forget closed apps, so reopening one starts fresh at the end.
    row.retain(|k| base.iter().any(|a| &key(a) == k));
    let rank = |a: &AppEntry| row.iter().position(|k| *k == key(a));

    let mut out: Vec<AppEntry> = Vec::with_capacity(base.len());
    let mut placed: Vec<AppEntry> = base.iter().filter(|a| rank(a).is_some()).cloned().collect();
    placed.sort_by_key(|a| rank(a));
    out.extend(placed);
    for a in base.iter().filter(|a| rank(a).is_none()) {
        if a.pinned {
            // A new pin: after the last pin.
            let last_pin = out.iter().rposition(|o| o.pinned);
            out.insert(last_pin.map_or(0, |j| j + 1), a.clone());
        } else {
            out.push(a.clone()); // a newly opened app: at the end
        }
    }
    out
}

/// Pinned apps first (in your order, running or not), then other running apps
/// in the order they opened — then rearranged as you dragged them.
pub fn items(own: Option<isize>, pinned: &[String]) -> Vec<AppEntry> {
    let mut running = list(own);

    {
        let mut order = ORDER.lock().unwrap();
        order.retain(|k| running.iter().any(|a| &a.key == k));
        for a in &running {
            if !order.contains(&a.key) {
                order.push(a.key.clone());
            }
        }
        running.sort_by_key(|a| order.iter().position(|k| k == &a.key).unwrap_or(usize::MAX));
    }

    let mut out = Vec::new();
    for path in pinned {
        match running.iter().position(|a| a.pinnable && a.path.eq_ignore_ascii_case(path)) {
            Some(i) => {
                let mut a = running.remove(i);
                a.pinned = true;
                out.push(a);
            }
            None if is_shell_app(path) || std::path::Path::new(path).is_file() => out.push(AppEntry {
                key: path.clone(),
                path: path.clone(),
                name: display_name(path),
                windows: vec![],
                active: false,
                pinned: true,
                pinnable: true,
                aumid: None,
                mentions: None,
            }),
            None => {} // uninstalled: skip quietly
        }
    }
    out.extend(running);
    let mut out = arrange(out);
    out.iter_mut().for_each(fill_aumid);
    // Discord's pings, read from its server sidebar (discord.rs).
    for a in out.iter_mut().filter(|a| is_discord(&a.path)) {
        a.mentions = crate::apps::discord::mentions(&a.path);
    }
    out
}

/// Discord, its PTB or Canary build.
pub(crate) fn is_discord(path: &str) -> bool {
    let file = path.rsplit(['\\', '/']).next().unwrap_or("").to_ascii_lowercase();
    matches!(file.as_str(), "discord.exe" | "discordptb.exe" | "discordcanary.exe")
}

/// A window's title, by handle number.
pub(crate) fn window_title_of(h: isize) -> String {
    window_title(HWND(h as *mut c_void))
}

fn fill_aumid(a: &mut AppEntry) {
    a.aumid = if is_shell_app(&a.path) {
        Some(a.path[SHELL_APPS.len()..].to_string())
    } else {
        a.windows.first().and_then(|&h| cached_window_aumid(h))
    };
}

/// Every open app window with its app's AppUserModelID (for matching a
/// notification to a window).
pub fn windows_with_aumid(own: Option<isize>) -> Vec<(isize, Option<String>)> {
    let mut apps = list(own);
    apps.iter_mut().for_each(fill_aumid);
    apps.into_iter()
        .flat_map(|a| a.windows.into_iter().map(move |h| (h, a.aumid.clone())))
        .collect()
}

/// Press Win + `key` (opens Windows' own panels: Win+N notifications, Win+A
/// Quick Settings).
pub fn press_win(key: u16) {
    let vk = VIRTUAL_KEY(key);
    send_keys(&[(VK_LWIN, false), (vk, false), (vk, true), (VK_LWIN, true)]);
}

/// AppUserModelID set on a window (Electron apps, Office, …), cached per window.
fn cached_window_aumid(h: isize) -> Option<String> {
    static CACHE: OnceLock<Mutex<HashMap<isize, Option<String>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    if let Some(hit) = cache.lock().unwrap().get(&h) {
        return hit.clone();
    }
    let id = window_aumid(HWND(h as *mut c_void));
    let mut c = cache.lock().unwrap();
    if c.len() > 512 {
        c.clear(); // windows come and go; don't grow forever
    }
    c.insert(h, id.clone());
    id
}

fn name_cache() -> &'static Mutex<HashMap<String, String>> {
    static C: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

fn icon_cache() -> &'static Mutex<HashMap<String, String>> {
    static C: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

pub(crate) fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

// ---------------------------------------------------------------- listing

pub fn list(own: Option<isize>) -> Vec<AppEntry> {
    let fg = unsafe { GetForegroundWindow().0 as isize };
    let fg_hwnd = HWND(fg as *mut c_void);
    if fg != 0 && Some(fg) != own && (!is_own_window(fg_hwnd) || is_settings(fg_hwnd)) {
        *LAST_FOREGROUND.lock().unwrap() = fg;
    }
    let active = *LAST_FOREGROUND.lock().unwrap();

    let mut hwnds: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut hwnds as *mut _ as isize));
    }

    let mut apps: Vec<AppEntry> = Vec::new();
    for hwnd in hwnds {
        let id = hwnd.0 as isize;
        // Never list Arcbar's own popups (bar, menu, tray…); Settings is a
        // normal app window, so it is listed.
        if Some(id) == own || (is_own_window(hwnd) && !is_settings(hwnd)) || !is_taskbar_window(hwnd) {
            continue;
        }
        let Some(exe) = process_path(hwnd) else { continue };
        // Store / UWP apps (Settings, Calculator, ...): the window belongs to a host
        // or a versioned exe, so identify them by their AppUserModelID instead. The
        // shell then gives us their real icon and can launch / pin them.
        let path = match packaged_aumid(hwnd, &exe) {
            Some(aumid) => format!("{SHELL_APPS}{aumid}"),
            None => exe,
        };
        if path.to_lowercase().ends_with("\\applicationframehost.exe") {
            // UWP host we couldn't resolve: one entry per window, named by title.
            let title = window_title(hwnd);
            apps.push(AppEntry {
                key: format!("{path}#{id}"),
                path,
                name: title,
                windows: vec![id],
                active: id == active,
                pinned: false,
                pinnable: false,
                aumid: None,
                mentions: None,
            });
            continue;
        }
        match apps.iter_mut().find(|a| a.pinnable && a.path.eq_ignore_ascii_case(&path)) {
            Some(app) => {
                app.windows.push(id);
                app.active |= id == active;
            }
            None => apps.push(AppEntry {
                key: path.to_lowercase(),
                name: display_name(&path),
                path,
                windows: vec![id],
                active: id == active,
                pinned: false,
                pinnable: true,
                aumid: None,
                mentions: None,
            }),
        }
    }
    apps
}

/// Arcbar's Settings window (a normal app window, unlike its popups).
fn is_settings(hwnd: HWND) -> bool {
    is_own_window(hwnd) && window_title(hwnd) == crate::panels::settings::SETTINGS_TITLE
}

fn is_own_window(hwnd: HWND) -> bool {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    pid == std::process::id()
}

unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
    unsafe { (*(lparam.0 as *mut Vec<HWND>)).push(hwnd) };
    BOOL(1)
}

/// Roughly the same rules Alt+Tab / the real taskbar use.
pub(crate) fn is_taskbar_window(hwnd: HWND) -> bool {
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() {
            return false;
        }
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let owned = GetWindow(hwnd, GW_OWNER).map(|o| !o.is_invalid()).unwrap_or(false);
        if ex & WS_EX_APPWINDOW.0 == 0 && (owned || ex & WS_EX_TOOLWINDOW.0 != 0) {
            return false;
        }
        if GetWindowTextLengthW(hwnd) == 0 {
            return false;
        }
        // Windows on other virtual desktops / suspended UWP apps are "cloaked".
        let mut cloaked = 0u32;
        let _ = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut _ as *mut c_void,
            std::mem::size_of::<u32>() as u32,
        );
        cloaked == 0
    }
}

fn window_title(hwnd: HWND) -> String {
    unsafe {
        let len = GetWindowTextLengthW(hwnd);
        let mut buf = vec![0u16; len as usize + 1];
        let n = GetWindowTextW(hwnd, &mut buf);
        String::from_utf16_lossy(&buf[..n as usize])
    }
}

pub(crate) fn process_path(hwnd: HWND) -> Option<String> {
    unsafe {
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut size,
        );
        let _ = CloseHandle(handle);
        ok.ok()?;
        Some(String::from_utf16_lossy(&buf[..size as usize]))
    }
}

/// "Google Chrome" from the exe's version info, else the file name.
pub(crate) fn display_name(path: &str) -> String {
    if let Some(n) = name_cache().lock().unwrap().get(path) {
        return n.clone();
    }
    let name = if is_shell_app(path) { shell_display_name(path) } else { None };
    let name = name.or_else(|| file_description(path)).unwrap_or_else(|| {
        let file = path.rsplit('\\').next().unwrap_or(path);
        file.strip_suffix(".exe").or(file.strip_suffix(".EXE")).unwrap_or(file).to_string()
    });
    name_cache().lock().unwrap().insert(path.to_string(), name.clone());
    name
}

fn file_description(path: &str) -> Option<String> {
    unsafe {
        let wpath = wide(path);
        let size = GetFileVersionInfoSizeW(PCWSTR(wpath.as_ptr()), None);
        if size == 0 {
            return None;
        }
        let mut data = vec![0u8; size as usize];
        GetFileVersionInfoW(PCWSTR(wpath.as_ptr()), None, size, data.as_mut_ptr() as *mut c_void)
            .ok()?;

        let mut ptr: *mut c_void = std::ptr::null_mut();
        let mut len = 0u32;
        let q = wide("\\VarFileInfo\\Translation");
        if !VerQueryValueW(data.as_ptr() as _, PCWSTR(q.as_ptr()), &mut ptr, &mut len).as_bool()
            || len < 4
        {
            return None;
        }
        let lang = *(ptr as *const u16);
        let cp = *(ptr as *const u16).add(1);

        let q = wide(&format!("\\StringFileInfo\\{lang:04x}{cp:04x}\\FileDescription"));
        if !VerQueryValueW(data.as_ptr() as _, PCWSTR(q.as_ptr()), &mut ptr, &mut len).as_bool()
            || len == 0
        {
            return None;
        }
        let s = std::slice::from_raw_parts(ptr as *const u16, len as usize);
        let s = String::from_utf16_lossy(s).trim_end_matches('\0').trim().to_string();
        (!s.is_empty()).then_some(s)
    }
}

// ---------------------------------------------------------------- icons

/// PNG data URL of the app's icon (64px). Only successes are cached, so a
/// failed first try (app still starting, shell busy) is retried next time.
pub fn icon(path: &str) -> Option<String> {
    if let Some(hit) = icon_cache().lock().unwrap().get(path) {
        return Some(hit.clone());
    }
    let url = if is_shell_app(path) { extract_shell_icon(path) } else { extract_icon(path) }?;
    icon_cache().lock().unwrap().insert(path.to_string(), url.clone());
    Some(url)
}

fn extract_icon(path: &str) -> Option<String> {
    unsafe {
        let wpath = wide(path);
        let mut hicon = HICON::default();
        SHDefExtractIconW(PCWSTR(wpath.as_ptr()), 0, 0, Some(&mut hicon), None, 64)
            .ok()
            .ok()?;
        let png = hicon_to_png(hicon);
        let _ = DestroyIcon(hicon);
        Some(png_url(&png?))
    }
}

fn png_url(png: &[u8]) -> String {
    format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))
}

/// Icon of a packaged app via the shell (`shell:AppsFolder\<AUMID>`).
fn extract_shell_icon(path: &str) -> Option<String> {
    com_init();
    unsafe {
        let wpath = wide(path);
        let factory: IShellItemImageFactory =
            SHCreateItemFromParsingName(PCWSTR(wpath.as_ptr()), None).ok()?;
        let flags = SIIGBF(SIIGBF_ICONONLY.0 | SIIGBF_BIGGERSIZEOK.0);
        let hbm = factory.GetImage(SIZE { cx: 64, cy: 64 }, flags).ok()?;
        // Shell bitmaps carry premultiplied alpha.
        let png = hbitmap_to_png(hbm, true);
        let _ = DeleteObject(hbm.into());
        Some(png_url(&png?))
    }
}

unsafe fn hicon_to_png(hicon: HICON) -> Option<Vec<u8>> {
    unsafe {
        let mut info = ICONINFO::default();
        GetIconInfo(hicon, &mut info).ok()?;
        let png = hbitmap_to_png(info.hbmColor, false);
        let _ = DeleteObject(info.hbmColor.into());
        let _ = DeleteObject(info.hbmMask.into());
        png
    }
}

unsafe fn hbitmap_to_png(hbm: HBITMAP, premultiplied: bool) -> Option<Vec<u8>> {
    unsafe {
        let mut bm = BITMAP::default();
        GetObjectW(
            hbm.into(),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bm as *mut _ as *mut c_void),
        );
        let (w, h) = (bm.bmWidth, bm.bmHeight);

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut px = vec![0u8; (w * h * 4).max(0) as usize];
        let hdc = GetDC(None);
        let rows = GetDIBits(
            hdc,
            hbm,
            0,
            h as u32,
            Some(px.as_mut_ptr() as *mut c_void),
            &mut bmi,
            DIB_RGB_COLORS,
        );
        ReleaseDC(None, hdc);
        if rows == 0 || w == 0 || h == 0 {
            return None;
        }

        // BGRA -> RGBA. Old icons without alpha: make them opaque.
        let has_alpha = px.chunks_exact(4).any(|p| p[3] != 0);
        for p in px.chunks_exact_mut(4) {
            p.swap(0, 2);
            if !has_alpha {
                p[3] = 255;
            } else if premultiplied && p[3] != 0 && p[3] != 255 {
                let a = p[3] as u32;
                for c in &mut p[..3] {
                    *c = ((*c as u32 * 255 + a / 2) / a).min(255) as u8;
                }
            }
        }

        let mut out = Vec::new();
        let mut enc = png::Encoder::new(&mut out, w as u32, h as u32);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header().ok()?.write_image_data(&px).ok()?;
        Some(out)
    }
}

// ---------------------------------------------------------------- packaged apps

pub(crate) const SHELL_APPS: &str = "shell:AppsFolder\\";

fn is_shell_app(path: &str) -> bool {
    path.get(..SHELL_APPS.len()).is_some_and(|p| p.eq_ignore_ascii_case(SHELL_APPS))
        && path.len() > SHELL_APPS.len()
}

fn com_init() {
    // S_FALSE / RPC_E_CHANGED_MODE just mean COM is already up on this thread.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    }
}

/// AUMID of a Store / UWP window, or None for a plain Win32 app.
fn packaged_aumid(hwnd: HWND, exe: &str) -> Option<String> {
    let lower = exe.to_lowercase();
    if lower.ends_with("\\applicationframehost.exe") {
        window_aumid(hwnd).or_else(|| hosted_child_aumid(hwnd))
    } else if lower.contains("\\windowsapps\\") || lower.contains("\\systemapps\\") {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        process_aumid(pid).or_else(|| window_aumid(hwnd))
    } else {
        None
    }
}

/// The AppUserModelID the taskbar groups this window under.
fn window_aumid(hwnd: HWND) -> Option<String> {
    const PKEY_APPUSERMODEL_ID: PROPERTYKEY = PROPERTYKEY {
        fmtid: windows::core::GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3),
        pid: 5,
    };
    com_init();
    unsafe {
        let store: IPropertyStore = SHGetPropertyStoreForWindow(hwnd).ok()?;
        let value = store.GetValue(&PKEY_APPUSERMODEL_ID).ok()?;
        let s = PropVariantToStringAlloc(&value).ok()?;
        let out = s.to_string().ok();
        CoTaskMemFree(Some(s.0 as *const c_void));
        out.filter(|s| !s.is_empty())
    }
}

/// ApplicationFrameHost frames host the app's CoreWindow from another process.
fn hosted_child_aumid(frame: HWND) -> Option<String> {
    hosted_child_pid(frame).and_then(process_aumid)
}

/// The process behind a Store app's ApplicationFrameHost frame.
fn hosted_child_pid(frame: HWND) -> Option<u32> {
    struct Find {
        host_pid: u32,
        pid: u32,
    }
    unsafe extern "system" fn child(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let f = unsafe { &mut *(lparam.0 as *mut Find) };
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        if pid != 0 && pid != f.host_pid {
            f.pid = pid;
            return BOOL(0);
        }
        BOOL(1)
    }
    let mut f = Find { host_pid: 0, pid: 0 };
    unsafe {
        GetWindowThreadProcessId(frame, Some(&mut f.host_pid));
        let _ = EnumChildWindows(Some(frame), Some(child), LPARAM(&mut f as *mut _ as isize));
    }
    (f.pid != 0).then_some(f.pid)
}

pub(crate) fn process_aumid(pid: u32) -> Option<String> {
    unsafe {
        let handle: HANDLE = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut len = 0u32;
        let mut out = None;
        if GetApplicationUserModelId(handle, &mut len, None) == ERROR_INSUFFICIENT_BUFFER {
            let mut buf = vec![0u16; len as usize];
            if GetApplicationUserModelId(handle, &mut len, Some(PWSTR(buf.as_mut_ptr())))
                == ERROR_SUCCESS
            {
                let s = String::from_utf16_lossy(&buf[..len.saturating_sub(1) as usize]);
                out = (!s.is_empty()).then_some(s);
            }
        }
        let _ = CloseHandle(handle);
        out
    }
}

/// "Settings" for `shell:AppsFolder\windows.immersivecontrolpanel_...`.
pub(crate) fn shell_display_name(path: &str) -> Option<String> {
    com_init();
    unsafe {
        let wpath = wide(path);
        let item: IShellItem = SHCreateItemFromParsingName(PCWSTR(wpath.as_ptr()), None).ok()?;
        let s = item.GetDisplayName(SIGDN_NORMALDISPLAY).ok()?;
        let out = s.to_string().ok();
        CoTaskMemFree(Some(s.0 as *const c_void));
        out.filter(|s| !s.is_empty())
    }
}

// ---------------------------------------------------------------- actions

/// Taskbar click: focus the app, or minimize it if it's already in front.
pub fn activate(hwnd: isize) {
    let target = HWND(hwnd as *mut c_void);
    let was_front = *LAST_FOREGROUND.lock().unwrap() == hwnd;
    unsafe {
        if was_front && !IsIconic(target).as_bool() {
            let _ = ShowWindow(target, SW_MINIMIZE);
            *LAST_FOREGROUND.lock().unwrap() = 0;
            return;
        }
        if IsIconic(target).as_bool() {
            let _ = ShowWindow(target, SW_RESTORE);
        }
        if !SetForegroundWindow(target).as_bool() {
            // Windows blocks focus stealing; a synthetic Alt press unlocks it.
            send_keys(&[(VK_MENU, false), (VK_MENU, true)]);
            let _ = SetForegroundWindow(target);
        }
    }
    *LAST_FOREGROUND.lock().unwrap() = hwnd;
}

// ---------------------------------------------------------------- start menu

/// Start (or its search pane) currently has the foreground.
static START_OPEN: AtomicBool = AtomicBool::new(false);
/// When Start last lost the foreground.
static START_CLOSED_AT: Mutex<Option<Instant>> = Mutex::new(None);

fn is_start_window(hwnd: HWND) -> bool {
    process_path(hwnd).is_some_and(|p| {
        let p = p.to_lowercase();
        p.ends_with("\\startmenuexperiencehost.exe") || p.ends_with("\\searchhost.exe")
    })
}

unsafe extern "system" fn on_foreground(
    _hook: HWINEVENTHOOK,
    _event: u32,
    hwnd: HWND,
    _id_object: i32,
    _id_child: i32,
    _thread: u32,
    _time: u32,
) {
    let is_start = is_start_window(hwnd);
    if START_OPEN.swap(is_start, Ordering::SeqCst) && !is_start {
        *START_CLOSED_AT.lock().unwrap() = Some(Instant::now());
    }

    // Snapshots for window previews (snapshot.rs): the window you just left,
    // right now while it's still fully drawn; and the one you switched to, a
    // moment later, so it has one even if you leave it by minimizing.
    let id = hwnd.0 as isize;
    if id == 0 || is_own_window(hwnd) || !is_taskbar_window(hwnd) {
        return;
    }
    let prev = LAST_APP_FOREGROUND.swap(id, Ordering::SeqCst);
    if prev != 0 && prev != id {
        crate::apps::snapshot::capture(prev);
    }
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(800));
        if LAST_APP_FOREGROUND.load(Ordering::SeqCst) == id {
            crate::apps::snapshot::capture(id);
        }
    });
}

/// The last app window that had the foreground (for snapshots).
static LAST_APP_FOREGROUND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

/// Watch foreground changes. Call once on the main thread (it needs a message loop).
pub fn install_foreground_hook() {
    unsafe {
        SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            None,
            Some(on_foreground),
            0,
            0,
            WINEVENT_OUTOFCONTEXT,
        );
    }
}

/// Start button: open Start, or close it if it's open.
///
/// Clicking the bar takes focus, which already dismisses an open Start menu —
/// so if Start closed a moment ago, that click was the "close" and we stop here.
pub fn toggle_start() {
    let just_closed = START_CLOSED_AT
        .lock()
        .unwrap()
        .is_some_and(|t| t.elapsed() < Duration::from_millis(600));
    if just_closed {
        *START_CLOSED_AT.lock().unwrap() = None;
        return;
    }
    send_keys(&[(VK_LWIN, false), (VK_LWIN, true)]);
}

// ---------------------------------------------------------------- launch / close

/// Start an app, a file, a link or a `shell:`/protocol target (a pinned app,
/// a new window of a running one, Spotify, Task Manager…).
///
/// Explorer starts it, as the Windows taskbar does, so the app belongs to
/// Explorer, not to Arcbar: it keeps running when Arcbar stops, even where
/// Arcbar runs inside a job that ends everything it started (`tauri dev`
/// does that, and so can whatever launched Arcbar). On its own thread, so the
/// bar never waits on Explorer. Without Explorer (another shell), Arcbar
/// starts it itself.
pub fn launch(path: &str) {
    let path = path.to_owned();
    let spawned = std::thread::Builder::new().name("launch".into()).spawn(move || {
        if let Err(error) = launch_via_explorer(&path) {
            eprintln!("[arcbar] Explorer couldn't start {path} ({error}); starting it directly.");
            launch_directly(&path);
        }
    });
    if spawned.is_err() {
        eprintln!("[arcbar] couldn't start a launch thread");
    }
}

fn launch_directly(path: &str) {
    let wpath = wide(path);
    unsafe {
        ShellExecuteW(None, w!("open"), PCWSTR(wpath.as_ptr()), None, None, SW_SHOWNORMAL);
    }
}

/// Ask the desktop's own shell (Explorer's `Shell.Application` behind the
/// desktop window) to open `path`.
fn launch_via_explorer(path: &str) -> windows::core::Result<()> {
    use windows::{
        core::{Interface, BSTR},
        Win32::{
            System::{
                Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, IDispatch, IServiceProvider, CLSCTX_LOCAL_SERVER, COINIT_APARTMENTTHREADED},
                Variant::VARIANT,
            },
            UI::{
                Shell::{
                    IShellBrowser, IShellDispatch2, IShellFolderViewDual, IShellView, IShellWindows, ShellWindows, CSIDL_DESKTOP,
                    SID_STopLevelBrowser, SVGIO_BACKGROUND, SWC_DESKTOP, SWFO_NEEDDISPATCH,
                },
                WindowsAndMessaging::{AllowSetForegroundWindow, ASFW_ANY},
            },
        },
    };
    unsafe {
        // This thread is ours alone: set COM up for it, and down at the end.
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let result = (|| {
            let windows: IShellWindows = CoCreateInstance(&ShellWindows, None, CLSCTX_LOCAL_SERVER)?;
            let desktop = VARIANT::from(CSIDL_DESKTOP as i32);
            let mut hwnd = 0i32;
            let found: IDispatch = windows.FindWindowSW(&desktop, &VARIANT::default(), SWC_DESKTOP, &mut hwnd, SWFO_NEEDDISPATCH)?;
            // Windows lets only the process you just clicked bring a window to
            // the front, and that's Arcbar, not Explorer. Hand that right on to
            // Explorer and what it starts, or the app opens behind everything.
            let mut explorer = 0u32;
            GetWindowThreadProcessId(HWND(hwnd as isize as _), Some(&mut explorer));
            if explorer != 0 {
                let _ = AllowSetForegroundWindow(explorer);
            }
            let _ = AllowSetForegroundWindow(ASFW_ANY);
            let services: IServiceProvider = found.cast()?;
            let browser: IShellBrowser = services.QueryService(&SID_STopLevelBrowser)?;
            let view: IShellView = browser.QueryActiveShellView()?;
            let background: IDispatch = view.GetItemObject(SVGIO_BACKGROUND)?;
            let folder: IShellFolderViewDual = background.cast()?;
            let shell: IShellDispatch2 = folder.Application()?.cast()?;
            shell.ShellExecute(
                &BSTR::from(path),
                &VARIANT::default(),
                &VARIANT::default(),
                &VARIANT::from(BSTR::from("open")),
                &VARIANT::from(SW_SHOWNORMAL.0),
            )
        })();
        if init.is_ok() {
            CoUninitialize();
        }
        result
    }
}

// ---------------------------------------------------------------- end task

/// The process that really owns a window. A Store app's window belongs to
/// the shared ApplicationFrameHost, which hosts every Store app — ending that
/// would close them all — so for those it is the app's own process.
fn owning_pid(hwnd: HWND) -> Option<u32> {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if pid == 0 {
        return None;
    }
    let host = process_path(hwnd).is_some_and(|p| p.to_lowercase().ends_with(r"\applicationframehost.exe"));
    if host { hosted_child_pid(hwnd) } else { Some(pid) }
}

pub(crate) fn pid_exe(pid: u32) -> Option<String> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut size);
        let _ = CloseHandle(handle);
        ok.ok()?;
        Some(String::from_utf16_lossy(&buf[..size as usize]))
    }
}

/// End task is offered unless it would take down something that must keep
/// running: Windows' own shell (File Explorer is explorer.exe, which also
/// draws the desktop) or Arcbar itself (its Settings window).
pub fn can_end_task(hwnds: &[isize]) -> bool {
    let own = std::process::id();
    !hwnds.is_empty()
        && hwnds.iter().all(|&h| {
            owning_pid(HWND(h as *mut c_void)).is_some_and(|pid| {
                pid != own && !pid_exe(pid).is_some_and(|p| p.to_lowercase().ends_with(r"\explorer.exe"))
            })
        })
}

/// Force-quit the app owning these windows, like End task on the Windows
/// taskbar: ends its process (each distinct one once), unsaved work and all.
/// Returns how many processes were ended.
pub fn end_task(hwnds: &[isize]) -> usize {
    if !can_end_task(hwnds) {
        return 0;
    }
    let mut pids: Vec<u32> = hwnds.iter().filter_map(|&h| owning_pid(HWND(h as *mut c_void))).collect();
    pids.sort_unstable();
    pids.dedup();
    pids.into_iter()
        .filter(|&pid| unsafe {
            let Ok(h) = OpenProcess(PROCESS_TERMINATE, false, pid) else { return false };
            let ended = TerminateProcess(h, 1).is_ok();
            let _ = CloseHandle(h);
            ended
        })
        .count()
}

/// Politely ask windows to close (same as clicking their X).
pub fn close_windows(hwnds: &[isize]) -> usize {
    hwnds.iter().filter(|&&h| unsafe {
        PostMessageW(Some(HWND(h as *mut c_void)), WM_CLOSE, WPARAM(0), LPARAM(0)).is_ok()
    }).count()
}

fn send_keys(keys: &[(VIRTUAL_KEY, bool)]) {
    let inputs: Vec<INPUT> = keys
        .iter()
        .map(|&(vk, up)| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) },
                    ..Default::default()
                },
            },
        })
        .collect();
    unsafe {
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    fn tile(key: &str, pinned: bool) -> AppEntry {
        AppEntry {
            key: key.into(),
            path: key.into(),
            name: key.into(),
            windows: vec![],
            active: false,
            pinned,
            pinnable: true,
            aumid: None,
            mentions: None,
        }
    }

    #[test]
    fn knows_discord_builds() {
        assert!(is_discord(r"C:\Users\x\AppData\Local\Discord\app-1.0.9271\Discord.exe"));
        assert!(is_discord(r"C:\Users\x\AppData\Local\DiscordPTB\app-1.0.1230\DiscordPTB.exe"));
        assert!(!is_discord(r"C:\Program Files\Brave\brave.exe"));
    }

    #[test]
    fn dragged_order_wins_and_new_tiles_slot_in() {
        // An unpinned app dragged between two pins stays there and stays unpinned.
        set_row(vec!["a".into(), "t3".into(), "b".into()]);
        let base = vec![tile("A", true), tile("B", true), tile("t3", false), tile("new", false)];
        let out = arrange(base);
        let keys: Vec<_> = out.iter().map(|a| a.key.as_str()).collect();
        assert_eq!(keys, ["A", "t3", "B", "new"]);
        assert!(!out[1].pinned);
    }
}

#[cfg(test)]
mod launch_tests {
    /// Opens Notepad on the desktop, so it only runs when asked:
    /// `cargo test --lib launched_apps_belong_to_explorer -- --ignored`.
    #[test]
    #[ignore]
    fn launched_apps_belong_to_explorer() {
        use std::process::Command;
        let before: Vec<u32> = notepads();
        super::launch_via_explorer("notepad.exe").expect("Explorer starts it");
        let mut new = None;
        for _ in 0..50 {
            std::thread::sleep(std::time::Duration::from_millis(100));
            if let Some(pid) = notepads().into_iter().find(|p| !before.contains(p)) {
                new = Some(pid);
                break;
            }
        }
        let pid = new.expect("Notepad started");
        let parent = Command::new("powershell")
            .args(["-NoProfile", "-Command", &format!("(Get-Process -Id (Get-CimInstance Win32_Process -Filter 'ProcessId={pid}').ParentProcessId).ProcessName")])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_lowercase())
            .unwrap_or_default();
        let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/F"]).output();
        assert_eq!(parent, "explorer", "the launched app's parent is Explorer, not this process");
    }

    fn notepads() -> Vec<u32> {
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", "(Get-Process notepad -ErrorAction SilentlyContinue).Id"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).lines().filter_map(|l| l.trim().parse().ok()).collect()
    }
}

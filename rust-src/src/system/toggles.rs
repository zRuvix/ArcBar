//! The Quick panel's toggles: Night light, Dark mode and Stay awake.
//!
//! * Night light — Windows has no public call for it. Its state is a small
//!   record in the registry that Windows watches; this flips the on flag in
//!   it, the way Windows' own switch does.
//! * Dark mode — the two "use light theme" values behind Settings ›
//!   Personalization › Colors, then the message that tells apps to look again.
//! * Stay awake — a power request held by Arcbar, gone when Arcbar closes.

use std::{
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use windows::{
    core::{w, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HANDLE, LPARAM, WPARAM},
        System::{
            Power::{PowerCreateRequest, PowerRequestDisplayRequired, PowerRequestSystemRequired, PowerSetRequest},
            Registry::{
                RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, RegSetKeyValueW, HKEY, HKEY_CURRENT_USER,
                KEY_READ, REG_BINARY, REG_DWORD, RRF_RT_REG_BINARY, RRF_RT_REG_DWORD,
            },
            Threading::{POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0},
        },
        UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE},
    },
};

pub fn set(kind: &str, on: bool) -> Result<(), String> {
    match kind {
        "night_light" => set_night_light(on),
        "dark_mode" => set_dark_mode(on),
        "stay_awake" => set_stay_awake(on),
        _ => Err("Unknown setting.".into()),
    }
}

// ---------------------------------------------------------------- Night light

const CLOUD_STORE: &str = r"Software\Microsoft\Windows\CurrentVersion\CloudStore\Store\DefaultAccount\Current";
/// What every state record starts with, up to the time it was written.
const HEAD: [u8; 10] = [0x43, 0x42, 0x01, 0x00, 0x0A, 0x02, 0x01, 0x00, 0x2A, 0x06];
/// Between that time and the inner record's length.
const INNER: [u8; 3] = [0x2A, 0x2B, 0x0E];
/// The inner record's start.
const MAGIC: [u8; 4] = [0x43, 0x42, 0x01, 0x00];
/// The inner record's first field, there only while Night light is on.
const ON: [u8; 2] = [0x10, 0x00];

/// The state records: one for the PC and, on newer builds, per-display ones.
fn night_light_keys() -> Vec<HSTRING> {
    let mut out = Vec::new();
    unsafe {
        let mut key = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, &HSTRING::from(CLOUD_STORE), None, KEY_READ, &mut key).is_err() {
            return out;
        }
        let mut name = [0u16; 256];
        for i in 0.. {
            let mut len = name.len() as u32;
            if RegEnumKeyExW(key, i, Some(PWSTR(name.as_mut_ptr())), &mut len, None, Some(PWSTR::null()), None, None).is_err() {
                break;
            }
            let name = String::from_utf16_lossy(&name[..len as usize]);
            if let Some((_, kind)) = name.split_once('$')
                && kind.starts_with("windows.data.bluelightreduction.bluelightreductionstate")
            {
                out.push(HSTRING::from(format!(r"{CLOUD_STORE}\{name}\{kind}")));
            }
        }
        let _ = RegCloseKey(key);
    }
    out
}

fn read_record(key: &HSTRING) -> Option<Vec<u8>> {
    let mut data = vec![0u8; 1024];
    let mut size = data.len() as u32;
    let code = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, key, w!("Data"), RRF_RT_REG_BINARY, None, Some(data.as_mut_ptr() as *mut _), Some(&mut size))
    };
    data.truncate(size as usize);
    code.is_ok().then_some(data)
}

/// A state record, taken apart.
#[derive(Debug, PartialEq)]
struct Record<'a> {
    /// Seconds since 1970.
    written: u64,
    on: bool,
    /// The inner record after its start and on flag.
    body: &'a [u8],
    /// What follows the inner record.
    rest: &'a [u8],
}

/// None for anything that isn't exactly the expected shape, so an unfamiliar
/// Windows build is left alone.
fn parse(data: &[u8]) -> Option<Record<'_>> {
    let after = data.strip_prefix(&HEAD)?;
    // The time is a varint: 7 bits a byte, lowest first, top bit = more.
    let end = after.iter().take(9).position(|b| b & 0x80 == 0)?;
    let written = after[..=end].iter().enumerate().fold(0u64, |n, (i, b)| n | (u64::from(b & 0x7F) << (7 * i)));
    let (&len, after) = after[end + 1..].strip_prefix(&INNER)?.split_first()?;
    if len > 0x70 {
        return None; // a longer length wouldn't fit its one byte
    }
    let (inner, rest) = after.split_at_checked(len as usize)?;
    let body = inner.strip_prefix(&MAGIC)?;
    let (on, body) = match body.strip_prefix(&ON) {
        Some(body) => (true, body),
        None => (false, body),
    };
    Some(Record { written, on, body, rest })
}

fn build(record: &Record, on: bool, now: u64) -> Vec<u8> {
    let mut out = HEAD.to_vec();
    // Always newer than the record it replaces.
    let mut time = now.max(record.written + 1);
    while time >= 0x80 {
        out.push(time as u8 | 0x80);
        time >>= 7;
    }
    out.push(time as u8);
    out.extend(INNER);
    out.push((MAGIC.len() + if on { ON.len() } else { 0 } + record.body.len()) as u8);
    out.extend(MAGIC);
    if on {
        out.extend(ON);
    }
    out.extend(record.body);
    out.extend(record.rest);
    out
}

/// None if this Windows keeps no state Arcbar knows how to read.
pub fn night_light() -> Option<bool> {
    let records: Vec<_> = night_light_keys().iter().filter_map(read_record).collect();
    records.iter().filter_map(|data| parse(data)).max_by_key(|r| r.written).map(|r| r.on)
}

fn set_night_light(on: bool) -> Result<(), String> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let mut written = false;
    for key in night_light_keys() {
        let Some(data) = read_record(&key) else { continue };
        let Some(record) = parse(&data) else { continue };
        let new = build(&record, on, now);
        let code = unsafe {
            RegSetKeyValueW(HKEY_CURRENT_USER, &key, w!("Data"), REG_BINARY.0, Some(new.as_ptr() as *const _), new.len() as u32)
        };
        written |= code.is_ok();
    }
    if written { Ok(()) } else { Err("Windows didn't let Arcbar change Night light.".into()) }
}

// ---------------------------------------------------------------- Dark mode

const PERSONALIZE: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");

pub fn dark_mode() -> bool {
    let mut light = 1u32;
    let mut size = 4;
    unsafe {
        let _ = RegGetValueW(
            HKEY_CURRENT_USER,
            PERSONALIZE,
            w!("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some(&mut light as *mut u32 as *mut _),
            Some(&mut size),
        );
    }
    light == 0
}

fn set_dark_mode(on: bool) -> Result<(), String> {
    let light = u32::from(!on).to_le_bytes();
    for value in [w!("AppsUseLightTheme"), w!("SystemUsesLightTheme")] {
        let code = unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, PERSONALIZE, value, REG_DWORD.0, Some(light.as_ptr() as *const _), 4) };
        if code.is_err() {
            return Err("Windows didn't let Arcbar change the color mode.".into());
        }
    }
    unsafe {
        let what = w!("ImmersiveColorSet");
        SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, WPARAM(0), LPARAM(what.as_ptr() as isize), SMTO_ABORTIFHUNG, 500, None);
    }
    Ok(())
}

// ---------------------------------------------------------------- Stay awake

/// The power request's handle, while Stay awake is on.
static AWAKE: Mutex<Option<isize>> = Mutex::new(None);

pub fn stay_awake() -> bool {
    AWAKE.lock().unwrap().is_some()
}

fn set_stay_awake(on: bool) -> Result<(), String> {
    let mut awake = AWAKE.lock().unwrap();
    if !on {
        if let Some(handle) = awake.take() {
            unsafe {
                let _ = CloseHandle(HANDLE(handle as *mut _)); // ends the request
            }
        }
        return Ok(());
    }
    if awake.is_some() {
        return Ok(());
    }
    let mut reason: Vec<u16> = "Stay awake is on in Arcbar".encode_utf16().chain([0]).collect();
    let context = REASON_CONTEXT {
        Version: 0, // POWER_REQUEST_CONTEXT_VERSION
        Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
        Reason: REASON_CONTEXT_0 { SimpleReasonString: PWSTR(reason.as_mut_ptr()) },
    };
    unsafe {
        let failed = |_| "Windows didn't let Arcbar keep the PC awake.".to_string();
        let handle = PowerCreateRequest(&context).map_err(failed)?;
        let set = PowerSetRequest(handle, PowerRequestDisplayRequired).and_then(|_| PowerSetRequest(handle, PowerRequestSystemRequired));
        if let Err(error) = set {
            let _ = CloseHandle(handle);
            return Err(failed(error));
        }
        *awake = Some(handle.0 as isize);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Records as Windows writes them, switched off: the PC's and a per-display one.
    const PC: &str = "43420100 0A0201002A06 93F5FFD806 2A2B0E 13 43420100 D00A02C6149EDD99CDDEFAE2EE0100 000000";
    const DISPLAY: &str = "43420100 0A0201002A06 C8D4DFD806 2A2B0E 14 43420100 D00A02C61480A8FFACFECDE0EE010100 000000";

    fn bytes(hex: &str) -> Vec<u8> {
        let hex: String = hex.split_whitespace().collect();
        (0..hex.len() / 2).map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).unwrap()).collect()
    }

    #[test]
    fn night_light_switches_on_and_back_to_the_same_record() {
        for source in [PC, DISPLAY] {
            let off = bytes(source);
            let record = parse(&off).unwrap();
            assert!(!record.on);

            let on = build(&record, true, 1_797_399_100);
            assert_eq!(on.len(), off.len() + 2);
            let switched = parse(&on).unwrap();
            assert!(switched.on);
            assert_eq!(switched.written, 1_797_399_100);
            assert_eq!((switched.body, switched.rest), (record.body, record.rest));

            let again = build(&switched, false, 0); // a clock set back still moves on
            let back = parse(&again).unwrap();
            assert!(!back.on && back.written == switched.written + 1);
            assert_eq!((back.body, back.rest), (record.body, record.rest));
        }
    }

    #[test]
    fn unknown_records_are_left_alone() {
        assert!(parse(&[]).is_none());
        assert!(parse(&bytes("43420200 0A0201002A06 93F5FFD806 2A2B0E 01 00")).is_none());
        assert!(parse(&bytes(PC)[..30]).is_none());
    }

    #[test]
    fn stay_awake_turns_on_and_off() {
        assert!(set_stay_awake(true).is_ok() && stay_awake());
        assert!(set_stay_awake(false).is_ok() && !stay_awake());
    }
}

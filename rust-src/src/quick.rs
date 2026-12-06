//! Quick settings, controlled directly through Windows' public APIs:
//!
//! * volume and mute — Core Audio (the default output device)
//! * brightness — WMI `WmiMonitorBrightness` (a laptop's built-in screen;
//!   external monitors don't expose it this way, so the slider hides)
//! * Wi-Fi / Bluetooth on-off — WinRT `Windows.Devices.Radios`
//! * the connected network's name — the WLAN API
//!
//! Arcbar's Flight mode pauses enabled radios and restores those same radios.
//!
//! Every function does its own COM setup and is meant to run off the UI
//! thread (the commands use `spawn_blocking`).

use std::{sync::Mutex, thread, time::{Duration, Instant}};

use serde::Serialize;
use windows::{
    core::{w, BSTR, GUID},
    Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState},
    Win32::{
        Foundation::HANDLE,
        Media::Audio::{
            eConsole, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator, MMDeviceEnumerator,
        },
        NetworkManagement::WiFi::{
            wlan_interface_state_connected, wlan_intf_opcode_current_connection, WlanCloseHandle,
            WlanEnumInterfaces, WlanFreeMemory, WlanOpenHandle, WlanQueryInterface,
            WLAN_CONNECTION_ATTRIBUTES, WLAN_INTERFACE_INFO_LIST,
        },
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoSetProxyBlanket, CLSCTX_ALL, CLSCTX_INPROC_SERVER,
                COINIT_MULTITHREADED, EOAC_NONE, RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE,
            },
            Variant::VARIANT,
            Wmi::{
                IWbemClassObject, IWbemLocator, IWbemServices, WbemLocator, WBEM_FLAG_FORWARD_ONLY,
                WBEM_FLAG_RETURN_IMMEDIATELY, WBEM_GENERIC_FLAG_TYPE, WBEM_INFINITE,
            },
        },
    },
};

#[derive(Serialize, Default)]
pub struct State {
    /// 0–1; None if there is no output device.
    volume: Option<f32>,
    muted: bool,
    /// 0–100; None if the screen's brightness can't be controlled.
    brightness: Option<u8>,
    /// None if the PC has no radio of that kind.
    wifi: Option<bool>,
    wifi_name: Option<String>,
    bluetooth: Option<bool>,
    flight: bool,
    system_flight: bool,
    flight_restore_pending: bool,
}

fn com() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

pub fn state() -> State {
    com();
    let (volume, muted) = volume().map(|(v, m)| (Some(v), m)).unwrap_or((None, false));
    let (wifi, bluetooth, flight) = {
        let flight = FLIGHT.lock().unwrap();
        let radios = radios();
        let radio_on = |kind| {
            radios.iter().filter(|(k, _)| *k == kind).map(|(_, on)| *on).reduce(|any, on| any || on)
        };
        (radio_on(RadioKind::WiFi), radio_on(RadioKind::Bluetooth), flight.status)
    };
    let system_flight = system_flight_mode();
    State {
        volume,
        muted,
        brightness: brightness(),
        wifi,
        wifi_name: if wifi == Some(true) { wifi_name() } else { None },
        bluetooth,
        flight: system_flight || flight != FlightStatus::Off,
        system_flight,
        flight_restore_pending: flight == FlightStatus::RestorePending,
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum FlightStatus { Off, On, RestorePending }

struct Flight {
    status: FlightStatus,
    paused: Vec<Radio>,
}

static FLIGHT: Mutex<Flight> = Mutex::new(Flight { status: FlightStatus::Off, paused: Vec::new() });

/// Windows' own flight mode (set from its Quick Settings), read from the
/// registry value its radio manager keeps.
fn system_flight_mode() -> bool {
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD};
    let mut v = 0u32;
    let mut size = 4u32;
    unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            w!(r"SYSTEM\CurrentControlSet\Control\RadioManagement\SystemRadioState"),
            None,
            RRF_RT_REG_DWORD,
            None,
            Some(&mut v as *mut u32 as *mut core::ffi::c_void),
            Some(&mut size),
        )
        .is_ok()
            && v == 1
    }
}

// ---------------------------------------------------------------- volume

fn endpoint() -> windows::core::Result<IAudioEndpointVolume> {
    unsafe {
        let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        en.GetDefaultAudioEndpoint(eRender, eConsole)?.Activate(CLSCTX_ALL, None)
    }
}

fn volume() -> Option<(f32, bool)> {
    let v = endpoint().ok()?;
    unsafe { Some((v.GetMasterVolumeLevelScalar().ok()?, v.GetMute().ok()?.as_bool())) }
}

pub fn set_volume(level: f32) {
    com();
    if let Ok(v) = endpoint() {
        unsafe {
            let _ = v.SetMasterVolumeLevelScalar(level.clamp(0.0, 1.0), std::ptr::null());
            if level > 0.0 {
                let _ = v.SetMute(false, std::ptr::null()); // dragging up unmutes, like Windows
            }
        }
    }
}

pub fn set_mute(muted: bool) {
    com();
    if let Ok(v) = endpoint() {
        unsafe {
            let _ = v.SetMute(muted, std::ptr::null());
        }
    }
}

// ---------------------------------------------------------------- brightness

fn wmi() -> windows::core::Result<IWbemServices> {
    unsafe {
        let loc: IWbemLocator = CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER)?;
        let empty = BSTR::new();
        let svc = loc.ConnectServer(&BSTR::from(r"ROOT\WMI"), &empty, &empty, &empty, 0, &empty, None)?;
        CoSetProxyBlanket(
            &svc,
            10, // RPC_C_AUTHN_WINNT
            0,  // RPC_C_AUTHZ_NONE
            None,
            RPC_C_AUTHN_LEVEL_CALL,
            RPC_C_IMP_LEVEL_IMPERSONATE,
            None,
            EOAC_NONE,
        )?;
        Ok(svc)
    }
}

fn first(svc: &IWbemServices, query: &str) -> Option<IWbemClassObject> {
    unsafe {
        let flags = WBEM_GENERIC_FLAG_TYPE(WBEM_FLAG_FORWARD_ONLY.0 | WBEM_FLAG_RETURN_IMMEDIATELY.0);
        let en = svc.ExecQuery(&BSTR::from("WQL"), &BSTR::from(query), flags, None).ok()?;
        let mut objs = [None];
        let mut n = 0u32;
        let _ = en.Next(WBEM_INFINITE, &mut objs, &mut n);
        if n == 0 {
            return None;
        }
        objs[0].take()
    }
}

fn brightness() -> Option<u8> {
    let svc = wmi().ok()?;
    let obj = first(&svc, "SELECT CurrentBrightness FROM WmiMonitorBrightness WHERE Active=TRUE")?;
    let mut v = VARIANT::default();
    unsafe { obj.Get(w!("CurrentBrightness"), 0, &mut v, None, None).ok()? };
    i32::try_from(&v).ok().map(|b| b.clamp(0, 100) as u8)
}

pub fn set_brightness(level: u8) {
    com();
    let _ = (|| -> Option<()> {
        let svc = wmi().ok()?;
        let target = first(&svc, "SELECT * FROM WmiMonitorBrightnessMethods WHERE Active=TRUE")?;
        let mut path = VARIANT::default();
        unsafe { target.Get(w!("__PATH"), 0, &mut path, None, None).ok()? };
        let path = BSTR::try_from(&path).ok()?;
        unsafe {
            let mut class = None;
            svc.GetObject(&BSTR::from("WmiMonitorBrightnessMethods"), WBEM_GENERIC_FLAG_TYPE(0), None, Some(&mut class), None)
                .ok()?;
            let mut input = None;
            class?.GetMethod(w!("WmiSetBrightness"), 0, &mut input, std::ptr::null_mut()).ok()?;
            let args = input?.SpawnInstance(0).ok()?;
            args.Put(w!("Timeout"), 0, &VARIANT::from(1i32), 0).ok()?;
            args.Put(w!("Brightness"), 0, &VARIANT::from(level.min(100)), 0).ok()?;
            svc.ExecMethod(&path, &BSTR::from("WmiSetBrightness"), WBEM_GENERIC_FLAG_TYPE(0), None, &args, None, None)
                .ok()?;
        }
        Some(())
    })();
}

// ---------------------------------------------------------------- radios

/// (kind, on) for Wi-Fi and Bluetooth radios.
fn radios() -> Vec<(RadioKind, bool)> {
    all_radios().unwrap_or_default()
        .into_iter()
        .filter_map(|r| {
            let kind = r.Kind().ok()?;
            matches!(kind, RadioKind::WiFi | RadioKind::Bluetooth)
                .then(|| (kind, r.State().ok() == Some(RadioState::On)))
        })
        .collect()
}

fn all_radios() -> windows::core::Result<Vec<Radio>> {
    let list = Radio::GetRadiosAsync()?.join()?;
    (0..list.Size()?).map(|i| list.GetAt(i)).collect()
}

/// `kind`: "wifi", "bluetooth", or "all" (flight mode turns all off).
pub fn set_radio(kind: &str, on: bool) -> Result<(), String> {
    com();
    let mut flight = FLIGHT.lock().unwrap();
    let access = Radio::RequestAccessAsync().and_then(|op| op.join());
    if !matches!(access, Ok(RadioAccessStatus::Allowed)) {
        return Err("Windows didn't allow Arcbar to change the radios.".into());
    }
    if kind == "all" && on {
        return flight.restore();
    }
    if kind == "all" && flight.status != FlightStatus::Off {
        return Ok(());
    }

    let radios: Vec<_> = all_radios().map_err(|error| format!("Couldn't read the Windows radios. {error}"))?
        .into_iter().filter_map(|radio| {
        let k = radio.Kind().ok()?;
        let matches = match kind {
            "wifi" => k == RadioKind::WiFi,
            "bluetooth" => k == RadioKind::Bluetooth,
            "all" => matches!(k, RadioKind::WiFi | RadioKind::Bluetooth | RadioKind::MobileBroadband),
            _ => false,
        };
        matches.then_some(radio)
    }).collect();
    if radios.is_empty() {
        return Err("There are no matching radios to change.".into());
    }
    if kind == "all" {
        return flight.pause(radios);
    }

    if on && flight.status != FlightStatus::Off {
        flight.restore()?;
    }
    let state = if on { RadioState::On } else { RadioState::Off };
    let mut failed = false;
    for radio in radios {
        if radio.State().ok() != Some(state) && !(request_state(&radio, state) && confirm_state(&radio, state)) {
            failed = true;
        }
    }
    if failed { Err("Windows couldn't change every requested radio.".into()) } else { Ok(()) }
}

impl Flight {
    fn pause(&mut self, radios: Vec<Radio>) -> Result<(), String> {
        // Read every prior state before changing any of them.
        let mut enabled = Vec::new();
        for radio in radios {
            let state = radio.State().map_err(|error| format!("Couldn't read a radio's state. {error}"))?;
            if state == RadioState::On {
                enabled.push(radio);
            }
        }

        let expected = enabled.len();
        self.paused = enabled.into_iter().filter(|r| request_state(r, RadioState::Off)).collect();
        if self.paused.len() == expected && self.paused.iter().all(|r| confirm_state(r, RadioState::Off)) {
            self.status = FlightStatus::On;
            return Ok(());
        }

        self.restore().map_err(|error| format!("Couldn't turn on Flight mode. {error}"))?;
        Err("Windows couldn't turn off every enabled radio.".into())
    }

    fn restore(&mut self) -> Result<(), String> {
        // Keep failed restorations available for the next attempt.
        self.paused.retain(|r| !(request_state(r, RadioState::On) && confirm_state(r, RadioState::On)));
        if self.paused.is_empty() {
            self.status = FlightStatus::Off;
            Ok(())
        } else {
            self.status = FlightStatus::RestorePending;
            Err("Some radios couldn't be restored. Turn Flight mode off to retry.".into())
        }
    }
}

fn request_state(radio: &Radio, state: RadioState) -> bool {
    matches!(radio.SetStateAsync(state).and_then(|op| op.join()), Ok(RadioAccessStatus::Allowed))
}

fn confirm_state(radio: &Radio, state: RadioState) -> bool {
    let deadline = Instant::now() + Duration::from_secs(1);
    while radio.State().ok() != Some(state) {
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(40));
    }
    true
}

// ---------------------------------------------------------------- Wi-Fi name

fn wifi_name() -> Option<String> {
    unsafe {
        let mut version = 0u32;
        let mut h = HANDLE::default();
        if WlanOpenHandle(2, None, &mut version, &mut h) != 0 {
            return None;
        }
        let mut name = None;
        let mut list: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        if WlanEnumInterfaces(h, None, &mut list) == 0 && !list.is_null() {
            let count = (*list).dwNumberOfItems as usize;
            let items = std::slice::from_raw_parts((*list).InterfaceInfo.as_ptr(), count);
            for it in items {
                if it.isState != wlan_interface_state_connected {
                    continue;
                }
                let guid: GUID = it.InterfaceGuid;
                let mut size = 0u32;
                let mut data: *mut core::ffi::c_void = std::ptr::null_mut();
                if WlanQueryInterface(h, &guid, wlan_intf_opcode_current_connection, None, &mut size, &mut data, None) == 0
                    && !data.is_null()
                {
                    let attrs = &*(data as *const WLAN_CONNECTION_ATTRIBUTES);
                    let ssid = &attrs.wlanAssociationAttributes.dot11Ssid;
                    let bytes = &ssid.ucSSID[..(ssid.uSSIDLength as usize).min(32)];
                    name = Some(String::from_utf8_lossy(bytes).into_owned());
                    WlanFreeMemory(data);
                    break;
                }
            }
            WlanFreeMemory(list as *const core::ffi::c_void);
        }
        WlanCloseHandle(h, None);
        name.filter(|n| !n.is_empty())
    }
}


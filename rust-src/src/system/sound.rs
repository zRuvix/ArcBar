//! The Quick panel's Sound page, like Windows' own sound output panel:
//!
//! * output devices — Core Audio's active render endpoints, by name
//! * switching the default output — Windows' `IPolicyConfig`, the interface
//!   its own sound settings use; it isn't published, but it's been stable
//!   since Windows 7 and every sound switcher relies on it
//! * the volume mixer — each app's audio sessions on the default output
//!
//! Like quick.rs, every function does its own COM setup and is meant to run
//! off the UI thread.

use std::ffi::c_void;

use serde::Serialize;
use windows::{
    core::{Interface, GUID, PCWSTR, PWSTR},
    Win32::{
        Foundation::PROPERTYKEY,
        Media::Audio::{
            eCommunications, eConsole, eMultimedia, eRender, AudioSessionStateExpired, IAudioSessionControl2,
            IAudioSessionManager2, IMMDevice, IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator,
            DEVICE_STATE_ACTIVE,
        },
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, StructuredStorage::PropVariantToStringAlloc, CLSCTX_ALL,
            COINIT_MULTITHREADED, STGM_READ,
        },
    },
};

fn com() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

fn enumerator() -> windows::core::Result<IMMDeviceEnumerator> {
    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
}

// ---------------------------------------------------------------- outputs

#[derive(Serialize)]
pub struct Output {
    /// Core Audio endpoint id; pass back to switch to it.
    id: String,
    name: String,
    /// Windows' default output right now.
    default: bool,
}

/// PKEY_Device_FriendlyName: "Speakers (Realtek(R) Audio)".
const FRIENDLY_NAME: PROPERTYKEY = PROPERTYKEY {
    fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0),
    pid: 14,
};

fn device_id(d: &IMMDevice) -> Option<String> {
    unsafe {
        let p: PWSTR = d.GetId().ok()?;
        let id = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as *const c_void));
        id
    }
}

fn device_name(d: &IMMDevice) -> Option<String> {
    unsafe {
        let store = d.OpenPropertyStore(STGM_READ).ok()?;
        let value = store.GetValue(&FRIENDLY_NAME).ok()?;
        let p = PropVariantToStringAlloc(&value).ok()?;
        let name = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as *const c_void));
        name
    }
}

/// Active output devices, the default first, then by name.
pub fn outputs() -> Vec<Output> {
    com();
    let Ok(en) = enumerator() else { return Vec::new() };
    let default = unsafe { en.GetDefaultAudioEndpoint(eRender, eConsole) }.ok().and_then(|d| device_id(&d));
    let Ok(all) = (unsafe { en.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) }) else { return Vec::new() };
    let count = unsafe { all.GetCount() }.unwrap_or(0);
    let mut out: Vec<Output> = (0..count)
        .filter_map(|i| {
            let d = unsafe { all.Item(i) }.ok()?;
            let id = device_id(&d)?;
            let name = device_name(&d).unwrap_or_else(|| "Output device".into());
            Some(Output { default: default.as_deref() == Some(id.as_str()), id, name })
        })
        .collect();
    out.sort_by(|a, b| b.default.cmp(&a.default).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    out
}

/// Windows' policy-config interface (not in the SDK). Only the method order
/// matters to call `SetDefaultEndpoint`; the earlier ones are never called.
/// The names are Windows' own, hence the lint exception.
#[allow(non_snake_case, dead_code)]
mod policy {
    use std::ffi::c_void;
    use windows::core::{interface, IUnknown, IUnknown_Vtbl, HRESULT, PCWSTR};

    #[interface("f8679f50-850a-41cf-9c72-430f290290c8")]
    pub unsafe trait IPolicyConfig: IUnknown {
        fn GetMixFormat(&self, id: PCWSTR, format: *mut *mut c_void) -> HRESULT;
        fn GetDeviceFormat(&self, id: PCWSTR, default: i32, format: *mut *mut c_void) -> HRESULT;
        fn ResetDeviceFormat(&self, id: PCWSTR) -> HRESULT;
        fn SetDeviceFormat(&self, id: PCWSTR, endpoint: *mut c_void, mix: *mut c_void) -> HRESULT;
        fn GetProcessingPeriod(&self, id: PCWSTR, default: i32, period: *mut i64, min: *mut i64) -> HRESULT;
        fn SetProcessingPeriod(&self, id: PCWSTR, period: *mut i64) -> HRESULT;
        fn GetShareMode(&self, id: PCWSTR, mode: *mut c_void) -> HRESULT;
        fn SetShareMode(&self, id: PCWSTR, mode: *mut c_void) -> HRESULT;
        fn GetPropertyValue(&self, id: PCWSTR, fx: i32, key: *const c_void, value: *mut c_void) -> HRESULT;
        fn SetPropertyValue(&self, id: PCWSTR, fx: i32, key: *const c_void, value: *mut c_void) -> HRESULT;
        fn SetDefaultEndpoint(&self, id: PCWSTR, role: i32) -> HRESULT;
        fn SetEndpointVisibility(&self, id: PCWSTR, visible: i32) -> HRESULT;
    }

    /// Make `id` the default endpoint for `role` (console, multimedia, communications).
    pub fn set_default(p: &IPolicyConfig, id: PCWSTR, role: i32) -> HRESULT {
        unsafe { p.SetDefaultEndpoint(id, role) }
    }
}
use policy::IPolicyConfig;

/// CPolicyConfigClient.
const POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);

/// Make this the default output for everything (apps, media and calls), as
/// picking it in Windows' panel does.
pub fn set_output(id: &str) -> Result<(), String> {
    com();
    let config: IPolicyConfig =
        unsafe { CoCreateInstance(&POLICY_CONFIG, None, CLSCTX_ALL) }.map_err(|e| format!("Couldn't switch output. {e}"))?;
    let wide = crate::apps::wide(id);
    for role in [eConsole, eMultimedia, eCommunications] {
        policy::set_default(&config, PCWSTR(wide.as_ptr()), role.0)
            .ok()
            .map_err(|e| format!("Couldn't switch output. {e}"))?;
    }
    Ok(())
}

// ---------------------------------------------------------------- mixer

#[derive(Serialize)]
pub struct AppVolume {
    /// Identifies the app for changes: its exe path, lower-cased, or
    /// "system" for Windows' system sounds.
    key: String,
    name: String,
    icon: Option<String>,
    /// 0–1.
    volume: f32,
    muted: bool,
}

const SYSTEM: &str = "system";

/// Each audio session on the default output, labelled with its app's key.
/// An app can have several (Discord, browsers…), across several processes.
fn sessions() -> Vec<(String, u32, ISimpleAudioVolume)> {
    let Ok(en) = enumerator() else { return Vec::new() };
    unsafe {
        let Ok(dev) = en.GetDefaultAudioEndpoint(eRender, eConsole) else { return Vec::new() };
        let Ok(mgr) = dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { return Vec::new() };
        let Ok(list) = mgr.GetSessionEnumerator() else { return Vec::new() };
        let count = list.GetCount().unwrap_or(0);
        (0..count)
            .filter_map(|i| {
                let ctl = list.GetSession(i).ok()?;
                if ctl.GetState().ok()? == AudioSessionStateExpired {
                    return None; // the app closed its audio
                }
                let ctl2: IAudioSessionControl2 = ctl.cast().ok()?;
                let (key, pid) = if ctl2.IsSystemSoundsSession() == windows::Win32::Foundation::S_OK {
                    (SYSTEM.to_string(), 0)
                } else {
                    let pid = ctl2.GetProcessId().ok()?;
                    // A process we can't see (another user's) is left out.
                    (crate::apps::pid_exe(pid)?.to_lowercase(), pid)
                };
                Some((key, pid, ctl.cast::<ISimpleAudioVolume>().ok()?))
            })
            .collect()
    }
}

/// The volume mixer: one row per app on the default output, system sounds last.
pub fn mixer() -> Vec<AppVolume> {
    com();
    let mut out: Vec<AppVolume> = Vec::new();
    for (key, pid, vol) in sessions() {
        if out.iter().any(|a| a.key == key) {
            continue; // the app's other sessions follow its first
        }
        let (volume, muted) =
            unsafe { (vol.GetMasterVolume().unwrap_or(1.0), vol.GetMute().map(|m| m.as_bool()).unwrap_or(false)) };
        let (name, icon) = if key == SYSTEM {
            ("System sounds".to_string(), None)
        } else {
            let exe = crate::apps::pid_exe(pid).unwrap_or_else(|| key.clone());
            let name = crate::apps::display_name(&exe);
            (if name.is_empty() { exe.clone() } else { name }, crate::apps::icon(&exe))
        };
        out.push(AppVolume { key, name, icon, volume, muted });
    }
    out.sort_by(|a, b| {
        (a.key == SYSTEM).cmp(&(b.key == SYSTEM)).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    out
}

/// Set one app's volume (0–1) on all its sessions; raising it unmutes.
pub fn set_app_volume(key: &str, level: f32) {
    com();
    for (k, _, vol) in sessions() {
        if k == key {
            unsafe {
                let _ = vol.SetMasterVolume(level.clamp(0.0, 1.0), std::ptr::null());
                if level > 0.0 {
                    let _ = vol.SetMute(false, std::ptr::null());
                }
            }
        }
    }
}

pub fn set_app_mute(key: &str, muted: bool) {
    com();
    for (k, _, vol) in sessions() {
        if k == key {
            unsafe {
                let _ = vol.SetMute(muted, std::ptr::null());
            }
        }
    }
}
#[cfg(test)]
mod tests {
    /// Reads this PC's real outputs and mixer (changes nothing).
    /// Run with: cargo test --lib sound -- --ignored --nocapture
    #[test]
    #[ignore]
    fn lists_outputs_and_mixer() {
        for o in super::outputs() {
            println!("output: {} default={} id={}", o.name, o.default, o.id);
        }
        for a in super::mixer() {
            println!("mixer: {} key={} volume={:.2} muted={} icon={}", a.name, a.key, a.volume, a.muted, a.icon.is_some());
        }
    }
}

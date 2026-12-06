//! Paired Bluetooth devices for the Quick panel: list them (name, kind,
//! connected or not, battery) and connect / disconnect audio devices.
//!
//! * Listing — WinRT `Windows.Devices.Bluetooth` + device enumeration.
//! * Battery — the PnP property Windows' own Bluetooth page reads
//!   (DEVPKEY_Bluetooth_Battery), found on the device's driver nodes.
//! * Connect / disconnect — Windows has no simple public call for this. For
//!   audio devices (headphones, earbuds, speakers) we do what its own Connect
//!   button does underneath: find the device's Bluetooth audio driver through
//!   the audio endpoint topology and send it the one-shot reconnect or
//!   disconnect request (KSPROPSETID_BtAudio). Other devices (mice,
//!   keyboards) reconnect on their own when used, so the panel sends those to
//!   Settings.

use serde::Serialize;
use windows::{
    core::{Interface, HSTRING},
    Devices::{
        Bluetooth::{BluetoothConnectionStatus, BluetoothDevice, BluetoothMajorClass},
        Enumeration::{DeviceInformation, DeviceInformationKind},
    },
    Win32::{
        Media::{
            Audio::{
                eAll, IDeviceTopology, IMMDeviceEnumerator, IPart, MMDeviceEnumerator, DEVICE_STATE, DEVICE_STATEMASK_ALL,
            },
            KernelStreaming::{
                IKsControl, KSIDENTIFIER, KSIDENTIFIER_0, KSIDENTIFIER_0_0, KSPROPERTY_ONESHOT_DISCONNECT,
                KSPROPERTY_ONESHOT_RECONNECT, KSPROPERTY_TYPE_GET, KSPROPSETID_BtAudio,
            },
        },
        System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED},
    },
};

#[derive(Serialize, Clone)]
pub struct Device {
    /// WinRT device id (used to connect / disconnect).
    id: String,
    name: String,
    /// "audio", "peripheral" (mouse, keyboard…), "phone", "computer" or "other".
    kind: &'static str,
    connected: bool,
    /// 0–100 when Windows knows it.
    battery: Option<u8>,
    /// Audio devices can be connected from the panel.
    can_connect: bool,
}

/// DEVPKEY_Bluetooth_Battery.
const BATTERY_KEY: &str = "{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2";

fn com() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

/// Paired devices: connected first, then by name.
pub fn devices() -> Vec<Device> {
    com();
    let Ok(selector) = BluetoothDevice::GetDeviceSelectorFromPairingState(true) else { return Vec::new() };
    let Ok(found) = DeviceInformation::FindAllAsyncAqsFilter(&selector).and_then(|op| op.join()) else {
        return Vec::new();
    };
    let batteries = batteries();
    let mut out: Vec<Device> = (0..found.Size().unwrap_or(0))
        .filter_map(|i| found.GetAt(i).ok())
        .filter_map(|info| {
            let id = info.Id().ok()?;
            let dev = BluetoothDevice::FromIdAsync(&id).ok()?.join().ok()?;
            let address = format!("{:012X}", dev.BluetoothAddress().ok()?);
            let kind = match dev.ClassOfDevice().and_then(|c| c.MajorClass()) {
                Ok(BluetoothMajorClass::AudioVideo) => "audio",
                Ok(BluetoothMajorClass::Peripheral) => "peripheral",
                Ok(BluetoothMajorClass::Phone) => "phone",
                Ok(BluetoothMajorClass::Computer) => "computer",
                _ => "other",
            };
            let name = dev.Name().map(|n| n.to_string()).unwrap_or_default();
            Some(Device {
                id: id.to_string(),
                name: if name.is_empty() { info.Name().map(|n| n.to_string()).unwrap_or_default() } else { name },
                kind,
                connected: dev.ConnectionStatus().ok() == Some(BluetoothConnectionStatus::Connected),
                battery: batteries.iter().find(|(a, _)| a == &address).map(|(_, b)| *b),
                can_connect: kind == "audio",
            })
        })
        .collect();
    out.sort_by(|a, b| b.connected.cmp(&a.connected).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    out
}

/// (address as 12 hex digits, battery %) from the devices' driver nodes.
fn batteries() -> Vec<(String, u8)> {
    let props: windows_collections::IIterable<HSTRING> = vec![HSTRING::from(BATTERY_KEY)].into();
    // Bluetooth driver nodes (their ids start with BTHENUM); the battery
    // value sits on one of them (usually the hands-free one).
    let aqs = HSTRING::from("System.Devices.DeviceInstanceId:~<\"BTHENUM\"");
    let Ok(found) = DeviceInformation::FindAllAsyncWithKindAqsFilterAndAdditionalProperties(
        &aqs,
        &props,
        DeviceInformationKind::Device,
    )
    .and_then(|op| op.join()) else {
        return Vec::new();
    };
    (0..found.Size().unwrap_or(0))
        .filter_map(|i| found.GetAt(i).ok())
        .filter_map(|info| {
            let id = info.Id().ok()?.to_string().to_uppercase();
            let value = info.Properties().ok()?.Lookup(&HSTRING::from(BATTERY_KEY)).ok()?;
            let pct = value.cast::<windows::Foundation::IPropertyValue>().ok()?.GetUInt8().ok()?;
            // Driver node ids end with the address: …&0&AABBCCDDEEFF_C00000000
            let address = id.split('&').last()?.split('_').next()?.to_string();
            (address.len() == 12).then_some((address, pct.min(100)))
        })
        .collect()
}

/// Connect (`on`) or disconnect an audio device. Returns whether a driver took it.
pub fn set_connected(id: &str, on: bool) -> bool {
    com();
    let Some(address) = BluetoothDevice::FromIdAsync(&HSTRING::from(id))
        .ok()
        .and_then(|op| op.join().ok())
        .and_then(|d| d.BluetoothAddress().ok())
        .map(|a| format!("{a:012x}"))
    else {
        return false;
    };
    let request = if on { KSPROPERTY_ONESHOT_RECONNECT } else { KSPROPERTY_ONESHOT_DISCONNECT };
    let mut done = false;
    for ks in bt_audio_drivers(&address) {
        let prop = KSIDENTIFIER {
            Anonymous: KSIDENTIFIER_0 {
                Anonymous: KSIDENTIFIER_0_0 { Set: KSPROPSETID_BtAudio, Id: request.0 as u32, Flags: KSPROPERTY_TYPE_GET },
            },
        };
        let mut returned = 0u32;
        unsafe {
            if ks
                .KsProperty(&prop, std::mem::size_of::<KSIDENTIFIER>() as u32, std::ptr::null_mut(), 0, &mut returned)
                .is_ok()
            {
                done = true;
            }
        }
    }
    done
}

/// The Bluetooth audio drivers (one per profile: stereo, hands-free) of the
/// device with this address, reached from its audio endpoints:
/// endpoint → its connector → the driver filter it connects to.
fn bt_audio_drivers(address: &str) -> Vec<IKsControl> {
    let mut out = Vec::new();
    let mut seen = Vec::<String>::new();
    unsafe {
        let Ok(en) = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL) else {
            return out;
        };
        let Ok(endpoints) = en.EnumAudioEndpoints(eAll, DEVICE_STATE(DEVICE_STATEMASK_ALL)) else { return out };
        for i in 0..endpoints.GetCount().unwrap_or(0) {
            let Ok(ep) = endpoints.Item(i) else { continue };
            let Ok(topo) = ep.Activate::<IDeviceTopology>(CLSCTX_ALL, None) else { continue };
            let Ok(conn) = topo.GetConnector(0) else { continue };
            let Ok(other) = conn.GetConnectedTo() else { continue };
            let Ok(part) = other.cast::<IPart>() else { continue };
            let Ok(ktopo) = part.GetTopologyObject() else { continue };
            let Ok(pid) = ktopo.GetDeviceId() else { continue };
            let driver = pid.to_string().unwrap_or_default();
            windows::Win32::System::Com::CoTaskMemFree(Some(pid.0 as *const core::ffi::c_void));
            let lower = driver.to_lowercase();
            if !lower.contains("bthenum") && !lower.contains("bthhfenum") || !lower.contains(address) {
                continue;
            }
            if seen.contains(&lower) {
                continue;
            }
            seen.push(lower);
            let Ok(dev) = en.GetDevice(&HSTRING::from(driver)) else { continue };
            if let Ok(ks) = dev.Activate::<IKsControl>(CLSCTX_ALL, None) {
                out.push(ks);
            }
        }
    }
    out
}


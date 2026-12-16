//! Wi-Fi networks for the Quick panel, through the WLAN API: what's in range,
//! which one is connected, and joining or leaving one.
//!
//! Windows treats the networks around you as your location. With Location off
//! (Settings › Privacy & security › Location) it refuses to list them, or even
//! to name the connected one; `Networks::blocked` says so, and the panel
//! offers the way to turn it on.

use std::{
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use windows::{
    core::{GUID, HSTRING, PCWSTR},
    Win32::{
        Foundation::{ERROR_ACCESS_DENIED, HANDLE},
        NetworkManagement::WiFi::*,
    },
};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Network {
    /// The SSID's bytes in hex: names aren't always valid text.
    id: String,
    name: String,
    /// 0–100.
    signal: u32,
    secured: bool,
    /// Windows has a profile for it, password included.
    saved: bool,
    connected: bool,
    /// False where joining takes more than a password (work and school networks).
    can_connect: bool,
}

#[derive(Serialize, Default)]
pub struct Networks {
    /// Windows won't list networks: Location is off.
    blocked: bool,
    networks: Vec<Network>,
}

/// A network with what it takes to join it.
struct Found {
    network: Network,
    interface: GUID,
    profile: Option<String>,
    auth: DOT11_AUTH_ALGORITHM,
    cipher: DOT11_CIPHER_ALGORITHM,
}

/// An open WLAN session, closed when dropped.
struct Wlan(HANDLE);

impl Drop for Wlan {
    fn drop(&mut self) {
        unsafe {
            WlanCloseHandle(self.0, None);
        }
    }
}

impl Wlan {
    fn open() -> Option<Self> {
        let mut version = 0;
        let mut handle = HANDLE::default();
        (unsafe { WlanOpenHandle(2, None, &mut version, &mut handle) } == 0).then_some(Self(handle))
    }

    fn interfaces(&self) -> Vec<(GUID, WLAN_INTERFACE_STATE)> {
        unsafe {
            let mut list: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
            if WlanEnumInterfaces(self.0, None, &mut list) != 0 || list.is_null() {
                return Vec::new();
            }
            let items = std::slice::from_raw_parts(
                (&raw const (*list).InterfaceInfo).cast::<WLAN_INTERFACE_INFO>(),
                (*list).dwNumberOfItems as usize,
            );
            let out = items.iter().map(|i| (i.InterfaceGuid, i.isState)).collect();
            WlanFreeMemory(list as *const _);
            out
        }
    }

    /// The connected network's SSID; None when not connected, or when Windows
    /// won't say (Location off).
    fn current(&self, interface: &GUID) -> Option<Vec<u8>> {
        unsafe {
            let mut size = 0;
            let mut data: *mut core::ffi::c_void = std::ptr::null_mut();
            if WlanQueryInterface(self.0, interface, wlan_intf_opcode_current_connection, None, &mut size, &mut data, None) != 0
                || data.is_null()
            {
                return None;
            }
            let attrs = &*(data as *const WLAN_CONNECTION_ATTRIBUTES);
            let name = ssid(&attrs.wlanAssociationAttributes.dot11Ssid);
            let connected = attrs.isState == wlan_interface_state_connected;
            WlanFreeMemory(data);
            (connected && !name.is_empty()).then_some(name)
        }
    }

    fn in_range(&self, interface: &GUID) -> Result<Vec<Found>, u32> {
        unsafe {
            let mut list: *mut WLAN_AVAILABLE_NETWORK_LIST = std::ptr::null_mut();
            let code = WlanGetAvailableNetworkList(self.0, interface, 0, None, &mut list);
            if code != 0 {
                return Err(code);
            }
            if list.is_null() {
                return Ok(Vec::new());
            }
            let items = std::slice::from_raw_parts(
                (&raw const (*list).Network).cast::<WLAN_AVAILABLE_NETWORK>(),
                (*list).dwNumberOfItems as usize,
            );
            let out = items.iter().filter_map(|n| found(n, *interface)).collect();
            WlanFreeMemory(list as *const _);
            Ok(out)
        }
    }

    /// Every network in range, once each. An error means Location is off.
    fn all(&self) -> Result<Vec<Found>, u32> {
        let mut out = Vec::new();
        for (interface, _) in self.interfaces() {
            match self.in_range(&interface) {
                Ok(found) => out.extend(found),
                Err(code) if code == ERROR_ACCESS_DENIED.0 => return Err(code),
                Err(_) => {} // this adapter is off
            }
        }
        Ok(merge(out))
    }

    fn add_profile(&self, interface: &GUID, xml: &str) -> Result<(), String> {
        let xml = HSTRING::from(xml);
        let mut reason = 0;
        // For everyone on this PC, like Windows; just this user if that isn't allowed.
        let mut code = 0;
        for flags in [0, WLAN_PROFILE_USER] {
            code = unsafe { WlanSetProfile(self.0, interface, flags, &xml, PCWSTR::null(), true, None, &mut reason) };
            if code != ERROR_ACCESS_DENIED.0 {
                break;
            }
        }
        match code {
            0 => Ok(()),
            _ if reason != 0 => Err("Windows didn't accept that password.".into()),
            _ => Err(format!("Windows couldn't save this network (error {code}).")),
        }
    }

    /// Wait until `interface` is on `want`. A wrong password shows as an
    /// attempt that starts and then ends up disconnected.
    fn wait_for(&self, interface: &GUID, want: &[u8]) -> bool {
        let deadline = Instant::now() + Duration::from_secs(20);
        let mut tried = false;
        let mut idle_since: Option<Instant> = None;
        while Instant::now() < deadline {
            thread::sleep(Duration::from_millis(200));
            if self.current(interface).as_deref() == Some(want) {
                return true;
            }
            let state = self.interfaces().into_iter().find(|(id, _)| id == interface).map(|(_, state)| state);
            if state == Some(wlan_interface_state_disconnected) {
                let since = *idle_since.get_or_insert_with(Instant::now);
                if since.elapsed() > Duration::from_secs(if tried { 2 } else { 6 }) {
                    return false;
                }
            } else {
                idle_since = None;
                tried |= state.is_some_and(|s| {
                    s == wlan_interface_state_associating
                        || s == wlan_interface_state_discovering
                        || s == wlan_interface_state_authenticating
                });
            }
        }
        false
    }
}

fn ssid(raw: &DOT11_SSID) -> Vec<u8> {
    raw.ucSSID[..(raw.uSSIDLength as usize).min(32)].to_vec()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02X}")).collect()
}

fn found(n: &WLAN_AVAILABLE_NETWORK, interface: GUID) -> Option<Found> {
    let name = ssid(&n.dot11Ssid);
    if name.is_empty() {
        return None; // hidden
    }
    let saved = n.dwFlags & WLAN_AVAILABLE_NETWORK_HAS_PROFILE != 0;
    let len = n.strProfileName.iter().position(|c| *c == 0).unwrap_or(n.strProfileName.len());
    let (auth, cipher) = (n.dot11DefaultAuthAlgorithm, n.dot11DefaultCipherAlgorithm);
    Some(Found {
        network: Network {
            id: hex(&name),
            name: String::from_utf8_lossy(&name).into_owned(),
            signal: n.wlanSignalQuality.min(100),
            // "Enhanced open" is encrypted, but there's no password to ask for.
            secured: n.bSecurityEnabled.as_bool() && auth != DOT11_AUTH_ALGO_OWE,
            saved,
            connected: n.dwFlags & WLAN_AVAILABLE_NETWORK_CONNECTED != 0,
            can_connect: saved || security(auth, cipher).is_some(),
        },
        interface,
        profile: saved.then(|| String::from_utf16_lossy(&n.strProfileName[..len])),
        auth,
        cipher,
    })
}

/// Windows lists a saved network twice (with and without its profile): keep
/// the connected or saved entry, and the strongest signal. Connected first,
/// then saved ones, then by signal.
fn merge(all: Vec<Found>) -> Vec<Found> {
    let mut out: Vec<Found> = Vec::new();
    for item in all {
        match out.iter_mut().find(|f| f.network.id == item.network.id) {
            None => out.push(item),
            Some(kept) => {
                let signal = kept.network.signal.max(item.network.signal);
                if (item.network.connected, item.network.saved) > (kept.network.connected, kept.network.saved) {
                    *kept = item;
                }
                kept.network.signal = signal;
            }
        }
    }
    out.sort_by(|a, b| {
        let rank = |f: &Found| (f.network.connected, f.network.saved, f.network.signal);
        rank(b).cmp(&rank(a)).then_with(|| a.network.name.to_lowercase().cmp(&b.network.name.to_lowercase()))
    });
    out
}

/// A profile's authentication and encryption, and whether it has a password.
/// None: this network needs more than a password.
fn security(auth: DOT11_AUTH_ALGORITHM, cipher: DOT11_CIPHER_ALGORITHM) -> Option<(&'static str, &'static str, bool)> {
    let encryption = if cipher == DOT11_CIPHER_ALGO_TKIP { "TKIP" } else { "AES" };
    match auth {
        a if a == DOT11_AUTH_ALGO_80211_OPEN && cipher == DOT11_CIPHER_ALGO_NONE => Some(("open", "none", false)),
        a if a == DOT11_AUTH_ALGO_OWE => Some(("OWE", "AES", false)),
        a if a == DOT11_AUTH_ALGO_WPA_PSK => Some(("WPAPSK", encryption, true)),
        a if a == DOT11_AUTH_ALGO_RSNA_PSK => Some(("WPA2PSK", encryption, true)),
        a if a == DOT11_AUTH_ALGO_WPA3_SAE => Some(("WPA3SAE", "AES", true)),
        _ => None,
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

/// The profile Windows keeps for a network.
fn profile_xml(name: &str, id: &str, security: (&str, &str, bool), password: &str) -> String {
    let (auth, encryption, keyed) = security;
    let key = if keyed {
        // 64 hex digits are the key itself; anything else is a passphrase.
        let raw = password.len() == 64 && password.bytes().all(|b| b.is_ascii_hexdigit());
        format!(
            "<sharedKey><keyType>{}</keyType><protected>false</protected><keyMaterial>{}</keyMaterial></sharedKey>",
            if raw { "networkKey" } else { "passPhrase" },
            escape(password)
        )
    } else {
        String::new()
    };
    format!(
        "<?xml version=\"1.0\"?><WLANProfile xmlns=\"http://www.microsoft.com/networking/WLAN/profile/v1\">\
         <name>{}</name><SSIDConfig><SSID><hex>{id}</hex></SSID></SSIDConfig>\
         <connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM><security>\
         <authEncryption><authentication>{auth}</authentication><encryption>{encryption}</encryption><useOneX>false</useOneX></authEncryption>\
         {key}</security></MSM></WLANProfile>",
        escape(name)
    )
}

/// Whether Wi-Fi is connected, and to what if Windows says.
pub fn connection() -> (bool, Option<String>) {
    let Some(wlan) = Wlan::open() else { return (false, None) };
    let Some((interface, _)) = wlan.interfaces().into_iter().find(|(_, s)| *s == wlan_interface_state_connected) else {
        return (false, None);
    };
    (true, wlan.current(&interface).map(|name| String::from_utf8_lossy(&name).into_owned()))
}

/// What's in range. `scan` also asks the adapters to look again; what they
/// find shows up in the calls over the next few seconds.
pub fn networks(scan: bool) -> Networks {
    let Some(wlan) = Wlan::open() else { return Networks::default() };
    if scan {
        for (interface, _) in wlan.interfaces() {
            unsafe {
                WlanScan(wlan.0, &interface, None, None, None);
            }
        }
    }
    match wlan.all() {
        Ok(all) => Networks { blocked: false, networks: all.into_iter().map(|f| f.network).collect() },
        Err(_) => Networks { blocked: true, networks: Vec::new() },
    }
}

/// Join a network: with its saved profile, or with a new one made from
/// `password`. A new profile that doesn't work is removed again.
pub fn connect(id: &str, password: Option<&str>) -> Result<(), String> {
    let wlan = Wlan::open().ok_or("Windows' Wi-Fi service isn't running.")?;
    let all = wlan.all().map_err(|_| "Turn on Location in Windows to see and join networks.")?;
    let target = all.into_iter().find(|f| f.network.id == id).ok_or("That network is out of range.")?;

    let (profile, created) = match (&target.profile, password) {
        (Some(profile), None) => (profile.clone(), false),
        (saved, password) => {
            let security = security(target.auth, target.cipher).ok_or("Join this network from Windows Settings.")?;
            let password = password.unwrap_or("");
            if security.2 && password.is_empty() {
                return Err("This network needs a password.".into());
            }
            let name = saved.clone().unwrap_or_else(|| target.network.name.clone());
            wlan.add_profile(&target.interface, &profile_xml(&name, id, security, password))?;
            (name, saved.is_none())
        }
    };

    let name = HSTRING::from(&profile);
    let params = WLAN_CONNECTION_PARAMETERS {
        wlanConnectionMode: wlan_connection_mode_profile,
        strProfile: PCWSTR(name.as_ptr()),
        dot11BssType: dot11_BSS_type_any,
        ..Default::default()
    };
    let started = unsafe { WlanConnect(wlan.0, &target.interface, &params, None) } == 0;
    let want: Vec<u8> = (0..id.len() / 2).filter_map(|i| u8::from_str_radix(id.get(i * 2..i * 2 + 2)?, 16).ok()).collect();
    if started && wlan.wait_for(&target.interface, &want) {
        return Ok(());
    }
    if created {
        unsafe {
            WlanDeleteProfile(wlan.0, &target.interface, &name, None);
        }
    }
    Err(if target.network.secured { "Couldn't join. Check the password." } else { "Couldn't join this network." }.into())
}

/// Leave the current network.
pub fn disconnect() -> Result<(), String> {
    let wlan = Wlan::open().ok_or("Windows' Wi-Fi service isn't running.")?;
    for (interface, state) in wlan.interfaces() {
        if state == wlan_interface_state_connected && unsafe { WlanDisconnect(wlan.0, &interface, None) } != 0 {
            return Err("Windows couldn't disconnect.".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(name: &str, signal: u32, saved: bool, connected: bool) -> Found {
        Found {
            network: Network { id: hex(name.as_bytes()), name: name.into(), signal, secured: true, saved, connected, can_connect: true },
            interface: GUID::zeroed(),
            profile: saved.then(|| name.into()),
            auth: DOT11_AUTH_ALGO_RSNA_PSK,
            cipher: DOT11_CIPHER_ALGO_CCMP,
        }
    }

    #[test]
    fn lists_each_network_once_connected_then_saved_then_strongest() {
        let out = merge(vec![
            item("weak", 20, false, false),
            item("strong", 90, false, false),
            item("home", 80, false, false),
            item("home", 70, true, true),
            item("office", 10, true, false),
        ]);
        let names: Vec<_> = out.iter().map(|f| f.network.name.as_str()).collect();
        assert_eq!(names, ["home", "office", "strong", "weak"]);
        assert_eq!(out[0].network.signal, 80);
        assert!(out[0].network.connected && out[0].profile.is_some());
    }

    #[test]
    fn profiles_escape_names_and_passwords() {
        let xml = profile_xml("A&B <5G>", "41", ("WPA2PSK", "AES", true), "p\"<&>'w");
        assert!(xml.contains("<name>A&amp;B &lt;5G&gt;</name>"));
        assert!(xml.contains("<keyMaterial>p&quot;&lt;&amp;&gt;&apos;w</keyMaterial>"));
        assert!(!profile_xml("Cafe", "43", ("open", "none", false), "").contains("sharedKey"));
    }

    #[test]
    fn work_networks_are_left_to_windows() {
        assert!(security(DOT11_AUTH_ALGO_RSNA, DOT11_CIPHER_ALGO_CCMP).is_none());
        assert!(security(DOT11_AUTH_ALGO_WPA3_SAE, DOT11_CIPHER_ALGO_CCMP).is_some());
    }
}

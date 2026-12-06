//! Battery level shown in the bar.

use serde::Serialize;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

#[derive(Serialize)]
pub struct Battery {
    /// 0–100, or None on machines without a battery (desktops): then nothing
    /// about charging is shown.
    percent: Option<u8>,
    /// The battery is taking charge right now.
    charging: bool,
    /// The charger is plugged in. It can be plugged in without charging: held
    /// near full, or while Windows / the maker's battery care limits charging.
    plugged: bool,
}

pub fn battery() -> Battery {
    let mut s = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut s) }.is_err() {
        return Battery { percent: None, charging: false, plugged: false };
    }
    // BatteryFlag 128 = no system battery; 255 / percent 255 = unknown.
    let present = s.BatteryFlag != 128 && s.BatteryFlag != 255 && s.BatteryLifePercent <= 100;
    Battery {
        percent: present.then_some(s.BatteryLifePercent),
        // BatteryFlag bit 8 is Windows' own "charging"; being plugged in alone isn't.
        charging: present && s.BatteryFlag & 8 != 0,
        plugged: present && s.ACLineStatus == 1,
    }
}

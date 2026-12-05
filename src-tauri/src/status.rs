//! Battery level shown in the bar.

use serde::Serialize;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

#[derive(Serialize)]
pub struct Battery {
    /// 0–100, or None on machines without a battery.
    percent: Option<u8>,
    charging: bool,
}

pub fn battery() -> Battery {
    let mut s = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut s) }.is_err() {
        return Battery { percent: None, charging: false };
    }
    // BatteryFlag 128 = no system battery; 255 / percent 255 = unknown.
    let present = s.BatteryFlag != 128 && s.BatteryFlag != 255 && s.BatteryLifePercent <= 100;
    Battery {
        percent: present.then_some(s.BatteryLifePercent),
        charging: present && (s.ACLineStatus == 1 || s.BatteryFlag & 8 != 0),
    }
}

//! Live readings for the System stats and Network speed widgets.
//!
//! CPU and network are rates, so each reading is compared with the previous
//! one: the first call after a long gap still answers, measured over the gap.

use std::{sync::Mutex, time::Instant};

use serde::Serialize;
use windows::Win32::{
    Foundation::FILETIME,
    NetworkManagement::{
        IpHelper::{FreeMibTable, GetIfTable2, MIB_IF_TABLE2},
        Ndis::IfOperStatusUp,
    },
    System::{
        SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
        Threading::GetSystemTimes,
    },
};

#[derive(Serialize, Default)]
pub struct Stats {
    /// 0–100, all cores together.
    cpu: f32,
    /// 0–100 of physical memory in use.
    mem: f32,
    mem_used_gb: f32,
    mem_total_gb: f32,
}

#[derive(Serialize, Default)]
pub struct NetSpeed {
    /// Bytes per second, all connected adapters together.
    down: f64,
    up: f64,
}

fn ticks(t: FILETIME) -> u64 {
    (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime)
}

/// (idle, kernel + user) at the last reading.
static CPU: Mutex<Option<(u64, u64)>> = Mutex::new(None);

fn cpu() -> f32 {
    let (mut idle, mut kernel, mut user) = Default::default();
    if unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.is_err() {
        return 0.0;
    }
    // Kernel time includes idle time.
    let now = (ticks(idle), ticks(kernel) + ticks(user));
    let mut last = CPU.lock().unwrap();
    let busy = match *last {
        Some((idle0, total0)) => {
            let total = now.1.saturating_sub(total0);
            let idle = now.0.saturating_sub(idle0);
            if total == 0 { 0.0 } else { (1.0 - idle as f64 / total as f64) * 100.0 }
        }
        None => 0.0,
    };
    *last = Some(now);
    busy.clamp(0.0, 100.0) as f32
}

pub fn stats() -> Stats {
    let mut m = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    let gb = |b: u64| b as f32 / 1024.0 / 1024.0 / 1024.0;
    let mut s = Stats { cpu: cpu(), ..Default::default() };
    if unsafe { GlobalMemoryStatusEx(&mut m) }.is_ok() && m.ullTotalPhys > 0 {
        let used = m.ullTotalPhys - m.ullAvailPhys;
        s.mem = used as f32 / m.ullTotalPhys as f32 * 100.0;
        s.mem_used_gb = gb(used);
        s.mem_total_gb = gb(m.ullTotalPhys);
    }
    s
}

/// (received, sent) bytes and when, at the last reading.
static NET: Mutex<Option<(u64, u64, Instant)>> = Mutex::new(None);

/// Bytes in and out so far over real, connected adapters (no loopback or
/// virtual filter layers, which would count the same traffic twice).
fn octets() -> Option<(u64, u64)> {
    let mut table: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
    unsafe {
        GetIfTable2(&mut table).ok().ok()?;
        let t = &*table;
        let rows = std::slice::from_raw_parts(t.Table.as_ptr(), t.NumEntries as usize);
        let (mut down, mut up) = (0u64, 0u64);
        for row in rows {
            let flags = row.InterfaceAndOperStatusFlags._bitfield;
            let hardware = flags & 1 != 0;
            let filter = flags & 2 != 0;
            if hardware && !filter && row.OperStatus == IfOperStatusUp {
                down += row.InOctets;
                up += row.OutOctets;
            }
        }
        FreeMibTable(table as *const _);
        Some((down, up))
    }
}

pub fn net_speed() -> NetSpeed {
    let Some((down, up)) = octets() else { return NetSpeed::default() };
    let now = Instant::now();
    let mut last = NET.lock().unwrap();
    let speed = match *last {
        Some((down0, up0, at)) => {
            let secs = now.duration_since(at).as_secs_f64();
            if secs < 0.05 {
                return NetSpeed::default();
            }
            NetSpeed {
                // An adapter dropping out makes the totals go down: read as 0.
                down: down.saturating_sub(down0) as f64 / secs,
                up: up.saturating_sub(up0) as f64 / secs,
            }
        }
        None => NetSpeed::default(),
    };
    *last = Some((down, up, now));
    speed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn readings_are_in_range() {
        stats();
        net_speed();
        std::thread::sleep(std::time::Duration::from_millis(300));
        let s = stats();
        let n = net_speed();
        println!("cpu {:.1}% mem {:.1}% ({:.1}/{:.1} GB) down {:.0} B/s up {:.0} B/s", s.cpu, s.mem, s.mem_used_gb, s.mem_total_gb, n.down, n.up);
        assert!((0.0..=100.0).contains(&s.cpu));
        assert!(s.mem > 0.0 && s.mem <= 100.0 && s.mem_total_gb > 0.0);
        assert!(n.down >= 0.0 && n.up >= 0.0);
    }
}

//! Discord's unread mentions, for the red count on its bar icon.
//!
//! Discord tells Windows about pings only through the badge it sets on its
//! (Explorer) taskbar button, which a replacement taskbar can't receive, and
//! it doesn't put the count in its window title or send pings as Windows
//! notifications while it runs. What it always does is label its server
//! sidebar for screen readers: "2 mentions, Server", "Unread messages,
//! Server"… So we read that sidebar through UI Automation, the same way a
//! screen reader would, and add up the mentions.
//!
//! Chromium builds that accessibility tree only once an assistive client asks
//! for it, so the first look at a Discord window turns it on (Discord then
//! keeps it up to date). Reading only the sidebar keeps each look cheap.

use std::{
    collections::HashMap,
    sync::Mutex,
    thread,
    time::Duration,
};

use windows::{
    core::{BSTR, BOOL},
    Win32::{
        Foundation::{HWND, LPARAM},
        System::{
            Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED},
            Variant::VARIANT,
        },
        UI::{
            Accessibility::{
                CUIAutomation, IUIAutomation, IUIAutomationElement, TreeScope_Descendants, UIA_NamePropertyId,
            },
            WindowsAndMessaging::{EnumWindows, GetClassNameW},
        },
    },
};

/// Lower-cased Discord exe path -> unread mentions.
static COUNTS: Mutex<Option<HashMap<String, u32>>> = Mutex::new(None);

const POLL: Duration = Duration::from_secs(3);
/// The accessible name Discord gives its server list.
const SIDEBAR: &str = "Servers sidebar";

/// Unread mentions for this Discord exe, if any.
pub fn mentions(path: &str) -> Option<u32> {
    COUNTS.lock().unwrap().as_ref()?.get(&path.to_lowercase()).copied().filter(|&n| n > 0)
}

pub fn start() {
    thread::spawn(|| unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(uia) = CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER) else {
            return;
        };
        // The sidebar element per Discord window, found once and reused.
        let mut sidebars: HashMap<isize, IUIAutomationElement> = HashMap::new();
        loop {
            let mut counts = HashMap::new();
            let windows = discord_windows();
            sidebars.retain(|h, _| windows.iter().any(|(w, _)| w == h));
            for (hwnd, path) in windows {
                let sidebar = match sidebars.get(&hwnd).filter(|s| still_sidebar(s)) {
                    Some(s) => Some(s.clone()),
                    None => find_sidebar(&uia, hwnd),
                };
                let Some(sidebar) = sidebar else {
                    sidebars.remove(&hwnd);
                    continue;
                };
                let n = sidebar_mentions(&uia, &sidebar);
                sidebars.insert(hwnd, sidebar);
                *counts.entry(path.to_lowercase()).or_insert(0) += n;
            }
            *COUNTS.lock().unwrap() = Some(counts);
            thread::sleep(POLL);
        }
    });
}

/// Discord's main windows (its Chromium frame), visible or hidden in the tray.
fn discord_windows() -> Vec<(isize, String)> {
    let mut hwnds: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut hwnds as *mut _ as isize));
    }
    hwnds
        .into_iter()
        .filter(|&h| class(h) == "Chrome_WidgetWin_1")
        .filter_map(|h| {
            let path = crate::apps::process_path(h)?;
            crate::apps::is_discord(&path).then_some((h.0 as isize, path))
        })
        .filter(|&(h, _)| !crate::apps::window_title_of(h).is_empty())
        .collect()
}

unsafe extern "system" fn collect(h: HWND, l: LPARAM) -> BOOL {
    unsafe { (*(l.0 as *mut Vec<HWND>)).push(h) };
    true.into()
}

fn class(h: HWND) -> String {
    let mut buf = [0u16; 64];
    let n = unsafe { GetClassNameW(h, &mut buf) } as usize;
    String::from_utf16_lossy(&buf[..n.min(buf.len())])
}

fn find_sidebar(uia: &IUIAutomation, hwnd: isize) -> Option<IUIAutomationElement> {
    unsafe {
        let root = uia.ElementFromHandle(HWND(hwnd as *mut _)).ok()?;
        let cond = uia.CreatePropertyCondition(UIA_NamePropertyId, &VARIANT::from(BSTR::from(SIDEBAR))).ok()?;
        // The first ask turns Chromium's tree on; it fills in a moment later,
        // so an empty answer now finds the sidebar on the next look.
        root.FindFirst(TreeScope_Descendants, &cond).ok()
    }
}

fn still_sidebar(e: &IUIAutomationElement) -> bool {
    unsafe { e.CurrentName().is_ok_and(|n| n == SIDEBAR) }
}

fn sidebar_mentions(uia: &IUIAutomation, sidebar: &IUIAutomationElement) -> u32 {
    let mut names: Vec<String> = Vec::new();
    unsafe {
        let Ok(all) = uia.CreateTrueCondition() else { return 0 };
        let Ok(found) = sidebar.FindAll(TreeScope_Descendants, &all) else { return 0 };
        let len = found.Length().unwrap_or(0);
        for i in 0..len {
            if let Ok(name) = found.GetElement(i).and_then(|e| e.CurrentName()) {
                names.push(name.to_string());
            }
        }
    }
    total_mentions(&names)
}

/// Add up "N mention(s)" across the sidebar's labels. A server's label is
/// repeated by a child text element, so each distinct label counts once.
pub(crate) fn total_mentions(names: &[String]) -> u32 {
    let mut seen: Vec<&str> = Vec::new();
    let mut total = 0;
    for name in names {
        if seen.contains(&name.as_str()) {
            continue;
        }
        seen.push(name);
        total += label_mentions(name);
    }
    total
}

/// "2 mentions, Rounit HQ" → 2; "Rounit HQ, 1 mention" → 1; anything else → 0.
fn label_mentions(label: &str) -> u32 {
    label
        .split(',')
        .filter_map(|part| {
            let part = part.trim().to_ascii_lowercase();
            let (n, rest) = part.split_once(' ')?;
            matches!(rest, "mention" | "mentions").then(|| n.trim_end_matches('+').parse::<u32>().ok()).flatten()
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_mentions_from_sidebar_labels() {
        let names: Vec<String> = [
            "Direct Messages",
            "Unread messages, Rounit HQ, Voice call active",
            "2 mentions, The Upside Down",
            "2 mentions, The Upside Down", // its repeated text child
            "KanuoR, 1 mention",
            "99+ mentions, Big Server",
            "Servers sidebar",
        ]
        .map(String::from)
        .to_vec();
        assert_eq!(total_mentions(&names), 2 + 1 + 99);
        assert_eq!(label_mentions("Mentions, a channel named mentions"), 0);
    }
}

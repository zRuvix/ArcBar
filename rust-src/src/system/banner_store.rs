//! Windows' own "Show notification banners" switch, per app, and the journal
//! that lets Arcbar always put it back.
//!
//! Windows keeps the switch at HKCU\…\Notifications\Settings\<AppUserModelID>
//! as the DWORD `ShowBanner` (absent = banners on). It's a lasting setting:
//! Windows won't undo Arcbar's change when Arcbar closes. So before changing
//! an app, its original value goes into a journal file, and everything that
//! restores (turning the feature off, quitting, the next launch, and the
//! recovery helper when Arcbar dies) restores from that journal alone.
//!
//! Plain std + Windows registry calls only: the recovery helper
//! (bin/arcbar-taskbar-recovery.rs) compiles this same file, and uses only
//! part of it.
#![allow(dead_code)]

use std::{
    fs,
    io::{self, Write},
    path::Path,
};

use windows::{
    core::{HSTRING, PWSTR},
    Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, WIN32_ERROR},
        System::Registry::{
            RegCloseKey, RegDeleteKeyValueW, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, RegSetKeyValueW, HKEY,
            HKEY_CURRENT_USER, KEY_READ, REG_DWORD, RRF_RT_REG_DWORD,
        },
    },
};

const SETTINGS: &str = r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings";
const VALUE: &str = "ShowBanner";

/// One app Arcbar switched off: its AppUserModelID and the value it had
/// (None: the value wasn't there, which Windows reads as "on").
pub type Entry = (String, Option<u32>);

fn subkey(aumid: &str) -> HSTRING {
    HSTRING::from(format!(r"{SETTINGS}\{aumid}"))
}

fn check(code: WIN32_ERROR) -> io::Result<()> {
    if code == ERROR_SUCCESS { Ok(()) } else { Err(io::Error::from_raw_os_error(code.0 as i32)) }
}

/// The app's `ShowBanner` value, if it has one.
pub fn read(aumid: &str) -> Option<u32> {
    let mut value: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    let code = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            &subkey(aumid),
            &HSTRING::from(VALUE),
            RRF_RT_REG_DWORD,
            None,
            Some(&mut value as *mut u32 as *mut _),
            Some(&mut size),
        )
    };
    (code == ERROR_SUCCESS).then_some(value)
}

/// Set the app's `ShowBanner` value, or remove it (back to Windows' default).
pub fn write(aumid: &str, value: Option<u32>) -> io::Result<()> {
    unsafe {
        match value {
            Some(v) => {
                let bytes = v.to_le_bytes();
                check(RegSetKeyValueW(
                    HKEY_CURRENT_USER,
                    &subkey(aumid),
                    &HSTRING::from(VALUE),
                    REG_DWORD.0,
                    Some(bytes.as_ptr() as *const _),
                    4,
                ))
            }
            None => {
                let code = RegDeleteKeyValueW(HKEY_CURRENT_USER, &subkey(aumid), &HSTRING::from(VALUE));
                if code == ERROR_FILE_NOT_FOUND { Ok(()) } else { check(code) }
            }
        }
    }
}

/// Every app Windows keeps notification settings for.
pub fn known_apps() -> Vec<String> {
    let mut out = Vec::new();
    unsafe {
        let mut key = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, &HSTRING::from(SETTINGS), None, KEY_READ, &mut key) != ERROR_SUCCESS {
            return out;
        }
        let mut name = [0u16; 512];
        for i in 0.. {
            let mut len = name.len() as u32;
            let code = RegEnumKeyExW(
                key,
                i,
                Some(PWSTR(name.as_mut_ptr())),
                &mut len,
                None,
                Some(PWSTR::null()),
                None,
                None,
            );
            if code != ERROR_SUCCESS {
                break;
            }
            out.push(String::from_utf16_lossy(&name[..len as usize]));
        }
        let _ = RegCloseKey(key);
    }
    out
}

// ------------------------------------------------------------- journal

/// The journal: one app per line, "<value or ->\t<AppUserModelID>".
pub fn load(journal: &Path) -> Vec<Entry> {
    let Ok(text) = fs::read_to_string(journal) else { return Vec::new() };
    text.lines()
        .filter_map(|line| {
            let (value, aumid) = line.split_once('\t')?;
            let value = if value == "-" { None } else { Some(value.parse().ok()?) };
            (!aumid.is_empty()).then(|| (aumid.to_string(), value))
        })
        .collect()
}

/// Write the journal so that a crash mid-write leaves the old one whole.
pub fn save(journal: &Path, entries: &[Entry]) -> io::Result<()> {
    if let Some(dir) = journal.parent() {
        fs::create_dir_all(dir)?;
    }
    let pending = journal.with_extension("tmp");
    let mut file = fs::File::create(&pending)?;
    for (aumid, value) in entries {
        let value = value.map_or_else(|| "-".to_string(), |v| v.to_string());
        writeln!(file, "{value}\t{aumid}")?;
    }
    file.sync_all()?;
    drop(file);
    fs::rename(pending, journal)
}

/// Put every journalled app back the way it was, then delete the journal.
/// An app whose switch someone has changed since (it isn't Arcbar's "off"
/// any more) is left as they set it. Apps that fail stay in the journal, for
/// the next try.
pub fn restore(journal: &Path) -> io::Result<()> {
    let entries = load(journal);
    let mut failed = Vec::new();
    for (aumid, original) in entries {
        if read(&aumid) != Some(0) {
            continue;
        }
        if write(&aumid, original).is_err() {
            failed.push((aumid, original));
        }
    }
    if failed.is_empty() {
        match fs::remove_file(journal) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
        Ok(())
    } else {
        save(journal, &failed)?;
        Err(io::Error::other(format!("{} apps couldn't be restored", failed.len())))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn journal_keeps_every_original_value() {
        let dir = std::env::temp_dir().join(format!("arcbar-banners-{}", std::process::id()));
        let journal = dir.join("banners.txt");
        let entries: Vec<Entry> = vec![
            ("Discord.Discord".into(), None),
            (r"{6D809377-6AF0-444B-8957-A3773F02200E}\App\app.exe".into(), Some(1)),
        ];
        save(&journal, &entries).unwrap();
        assert_eq!(load(&journal), entries);
        // An empty journal restores nothing and is removed.
        save(&journal, &[]).unwrap();
        restore(&journal).unwrap();
        assert!(!journal.exists());
        let _ = fs::remove_dir_all(dir);
    }

    /// Touches the real registry, on a made-up app only: run with --ignored.
    #[test]
    #[ignore]
    fn hides_and_restores_in_the_registry() {
        use windows::Win32::System::Registry::RegDeleteKeyW;
        let app = "Arcbar.SelfTest";
        let journal = std::env::temp_dir().join(format!("arcbar-banners-reg-{}.txt", std::process::id()));
        for original in [None, Some(1)] {
            write(app, original).unwrap();
            assert_eq!(read(app), original);
            save(&journal, &[(app.to_string(), original)]).unwrap();
            write(app, Some(0)).unwrap();
            assert_eq!(read(app), Some(0));
            restore(&journal).unwrap();
            assert_eq!(read(app), original, "restored to the original");
            assert!(!journal.exists());
        }
        // Someone changed it since: restore leaves their choice alone.
        save(&journal, &[(app.to_string(), None)]).unwrap();
        write(app, Some(1)).unwrap();
        restore(&journal).unwrap();
        assert_eq!(read(app), Some(1));
        unsafe {
            let _ = RegDeleteKeyW(HKEY_CURRENT_USER, &subkey(app));
        }
        assert_eq!(read(app), None);
    }
}

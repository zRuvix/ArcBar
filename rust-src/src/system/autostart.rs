//! Start with Windows: Arcbar's entry in the per-user Run key
//! (HKCU\Software\Microsoft\Windows\CurrentVersion\Run), the same place
//! Settings › Apps › Startup lists and lets you switch off.
//!
//! Written on every launch from the saved setting, so the entry always points
//! at the program that's actually installed (an update or a move keeps it
//! right). Dev builds never register themselves: a startup entry pointing at
//! a build folder would start a half-built Arcbar at every sign-in.

use windows::{
    core::HSTRING,
    Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS},
        System::Registry::{RegDeleteKeyValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ},
    },
};

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const NAME: &str = "Arcbar";

/// Add or remove Arcbar's startup entry.
pub fn apply(on: bool) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Ok(());
    }
    let (key, name) = (HSTRING::from(RUN), HSTRING::from(NAME));
    let code = unsafe {
        if on {
            let exe = std::env::current_exe().map_err(|e| format!("Couldn't find Arcbar's program file. {e}"))?;
            // Quoted, as a REG_SZ including its terminating NUL.
            let value: Vec<u16> = format!("\"{}\"", exe.display()).encode_utf16().chain([0]).collect();
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                &key,
                &name,
                REG_SZ.0,
                Some(value.as_ptr() as *const _),
                (value.len() * 2) as u32,
            )
        } else {
            match RegDeleteKeyValueW(HKEY_CURRENT_USER, &key, &name) {
                ERROR_FILE_NOT_FOUND => ERROR_SUCCESS,
                code => code,
            }
        }
    };
    if code == ERROR_SUCCESS {
        Ok(())
    } else {
        Err(format!("Couldn't change whether Arcbar starts with Windows. {}", windows::core::Error::from(code.to_hresult()).message()))
    }
}

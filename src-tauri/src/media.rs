//! Now playing for bar widgets, through Windows' media controls (the same
//! sessions the volume flyout shows). Spotify publishes its track, cover art
//! and play state there, so no Spotify account or API key is needed.

use std::sync::Mutex;

use base64::Engine;
use serde::Serialize;
use windows::{
    Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    },
    Storage::Streams::DataReader,
    Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED},
};

#[derive(Serialize, Clone, Default)]
pub struct NowPlaying {
    /// Spotify has a media session (it's open and has a track loaded).
    pub active: bool,
    pub title: String,
    pub artist: String,
    pub playing: bool,
    /// Cover art as a data URL.
    pub art: Option<String>,
    pub can_prev: bool,
    pub can_next: bool,
}

fn com() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

fn spotify_session() -> Option<Session> {
    com();
    let manager = Manager::RequestAsync().ok()?.join().ok()?;
    let sessions = manager.GetSessions().ok()?;
    (0..sessions.Size().ok()?).filter_map(|i| sessions.GetAt(i).ok()).find(|s| {
        s.SourceAppUserModelId().is_ok_and(|id| id.to_string().to_lowercase().contains("spotify"))
    })
}

/// Cover art is only read again when the track changes.
static ART: Mutex<Option<(String, Option<String>)>> = Mutex::new(None);

pub fn spotify() -> NowPlaying {
    let Some(session) = spotify_session() else { return NowPlaying::default() };
    let mut now = NowPlaying { active: true, ..Default::default() };
    if let Ok(info) = session.GetPlaybackInfo() {
        now.playing = info.PlaybackStatus().is_ok_and(|s| s == Status::Playing);
        if let Ok(c) = info.Controls() {
            now.can_prev = c.IsPreviousEnabled().unwrap_or(false);
            now.can_next = c.IsNextEnabled().unwrap_or(false);
        }
    }
    let Some(props) = session.TryGetMediaPropertiesAsync().ok().and_then(|op| op.join().ok()) else { return now };
    now.title = props.Title().map(|s| s.to_string()).unwrap_or_default();
    now.artist = props.Artist().map(|s| s.to_string()).unwrap_or_default();

    let key = format!("{}\u{1f}{}", now.title, now.artist);
    let mut cache = ART.lock().unwrap();
    match cache.as_ref() {
        Some((k, art)) if *k == key && art.is_some() => now.art = art.clone(),
        _ => {
            // Spotify can publish the title a moment before the art: keep
            // trying while it's missing.
            let art = props.Thumbnail().ok().and_then(|t| read_art(&t));
            *cache = Some((key, art.clone()));
            now.art = art;
        }
    }
    now
}

fn read_art(thumb: &windows::Storage::Streams::IRandomAccessStreamReference) -> Option<String> {
    let stream = thumb.OpenReadAsync().ok()?.join().ok()?;
    let size = u32::try_from(stream.Size().ok()?).ok().filter(|&n| n > 0 && n < 8_000_000)?;
    let mime = stream.ContentType().map(|s| s.to_string()).unwrap_or_default();
    let reader = DataReader::CreateDataReader(&stream).ok()?;
    let loaded = reader.LoadAsync(size).ok()?.join().ok()?;
    let mut bytes = vec![0u8; loaded as usize];
    reader.ReadBytes(&mut bytes).ok()?;
    let mime = if mime.starts_with("image/") { mime } else { "image/jpeg".into() };
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// "toggle" | "next" | "prev"
pub fn control(action: &str) -> Result<(), String> {
    let session = spotify_session().ok_or("Spotify isn't playing anything.")?;
    let op = match action {
        "toggle" => session.TryTogglePlayPauseAsync(),
        "next" => session.TrySkipNextAsync(),
        "prev" => session.TrySkipPreviousAsync(),
        _ => return Err(format!("Unknown media action: {action}")),
    };
    match op.and_then(|op| op.join()) {
        Ok(true) => Ok(()),
        _ => Err("Spotify didn't respond.".into()),
    }
}

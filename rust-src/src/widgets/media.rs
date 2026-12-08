//! Now playing for bar widgets, through Windows' media controls (the same
//! sessions the volume flyout shows). Spotify publishes its track, cover art
//! and play state there, so no Spotify account or API key is needed.

use std::{
    sync::{atomic::{AtomicU64, Ordering}, mpsc, Mutex},
    thread,
    time::Duration,
};

use base64::Engine;
use serde::Serialize;
use windows::{
    Media::MediaPlaybackAutoRepeatMode as Repeat,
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
    pub album: String,
    /// Where the song is, in ms, as of this reading (extrapolated from when
    /// Spotify last reported it). `None` when it doesn't say.
    pub position_ms: Option<u64>,
    /// How long the song is, in ms. `None` when Spotify doesn't say.
    pub duration_ms: Option<u64>,
    /// Jumping to another point in the song is allowed.
    pub can_seek: bool,
    /// Shuffle on or off; `None` if Spotify doesn't let Windows change it.
    pub shuffle: Option<bool>,
    /// "off" | "list" | "track"; `None` if Spotify doesn't let Windows change it.
    pub repeat: Option<String>,
}

/// Now, in Windows' 100 ns ticks since 1601 (what media timelines use).
fn now_ticks() -> i64 {
    let unix = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as i64 / 100)
        .unwrap_or(0);
    unix + 116_444_736_000_000_000
}

fn com() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

// All media calls run on one thread that keeps its session manager alive.
// A manager made fresh for every poll, on whichever pool thread the call
// lands on, could serve a song that ended minutes ago; and a WinRT call that
// never answers must not hold up the bar. Callers wait a short while, and a
// worker that stops answering is replaced.

enum Job {
    State(mpsc::Sender<NowPlaying>),
    Control(String, mpsc::Sender<Result<(), String>>),
}

/// The live worker: a number for each one started, and its queue.
static WORKER: Mutex<Option<(u64, mpsc::Sender<Job>)>> = Mutex::new(None);
static STARTED: AtomicU64 = AtomicU64::new(0);
const WAIT: Duration = Duration::from_secs(3);

fn worker() -> (u64, mpsc::Sender<Job>) {
    let mut slot = WORKER.lock().unwrap();
    if let Some(live) = slot.as_ref() {
        return live.clone();
    }
    let (tx, rx) = mpsc::channel::<Job>();
    thread::Builder::new()
        .name("arcbar-media".into())
        .spawn(move || {
            com();
            let mut manager: Option<Manager> = None;
            for job in rx {
                if manager.is_none() {
                    manager = Manager::RequestAsync().ok().and_then(|op| op.join().ok());
                }
                let session = manager.as_ref().and_then(spotify_session);
                // No Spotify session: ask for a fresh manager next time, in
                // case this one stopped hearing about new sessions.
                if session.is_none() {
                    manager = None;
                }
                match job {
                    Job::State(reply) => {
                        let _ = reply.send(session.map(|s| read_state(&s)).unwrap_or_default());
                    }
                    Job::Control(action, reply) => {
                        let _ = reply.send(match session {
                            Some(s) => send_control(&s, &action),
                            None => Err("Spotify isn't playing anything.".into()),
                        });
                    }
                }
            }
        })
        .expect("couldn't start the media thread");
    let id = STARTED.fetch_add(1, Ordering::Relaxed);
    *slot = Some((id, tx.clone()));
    (id, tx)
}

/// Run a job on the media thread, or give up after `WAIT` and start a new one.
fn ask<T>(job: impl FnOnce(mpsc::Sender<T>) -> Job) -> Option<T> {
    let (reply, answer) = mpsc::channel();
    let (id, tx) = worker();
    let answer = tx.send(job(reply)).ok().and_then(|_| answer.recv_timeout(WAIT).ok());
    if answer.is_none() {
        // Gone, or stuck in a WinRT call: abandon it, the next call starts a new thread.
        let mut slot = WORKER.lock().unwrap();
        if slot.as_ref().is_some_and(|(current, _)| *current == id) {
            *slot = None;
        }
    }
    answer
}

pub fn spotify() -> NowPlaying {
    ask(Job::State).unwrap_or_default()
}

/// "toggle" | "next" | "prev" | "seek:<ms>" | "shuffle:on|off" | "repeat:off|list|track"
pub fn control(action: &str) -> Result<(), String> {
    let action = action.to_string();
    ask(|reply| Job::Control(action, reply)).unwrap_or_else(|| Err("Spotify didn't respond.".into()))
}

fn spotify_session(manager: &Manager) -> Option<Session> {
    let sessions = manager.GetSessions().ok()?;
    let spotify: Vec<Session> = (0..sessions.Size().ok()?)
        .filter_map(|i| sessions.GetAt(i).ok())
        .filter(|s| s.SourceAppUserModelId().is_ok_and(|id| id.to_string().to_lowercase().contains("spotify")))
        .collect();
    // Several (an old one left behind): the one that's playing, else the newest.
    let playing = spotify.iter().find(|s| {
        s.GetPlaybackInfo().and_then(|i| i.PlaybackStatus()).is_ok_and(|st| st == Status::Playing)
    });
    playing.cloned().or_else(|| spotify.last().cloned())
}

/// Cover art is only read again when the track changes.
static ART: Mutex<Option<(String, Option<String>)>> = Mutex::new(None);

fn read_state(session: &Session) -> NowPlaying {
    let mut now = NowPlaying { active: true, ..Default::default() };
    if let Ok(info) = session.GetPlaybackInfo() {
        now.playing = info.PlaybackStatus().is_ok_and(|s| s == Status::Playing);
        if let Ok(c) = info.Controls() {
            now.can_prev = c.IsPreviousEnabled().unwrap_or(false);
            now.can_next = c.IsNextEnabled().unwrap_or(false);
            now.can_seek = c.IsPlaybackPositionEnabled().unwrap_or(false);
            if c.IsShuffleEnabled().unwrap_or(false) {
                now.shuffle = Some(info.IsShuffleActive().and_then(|v| v.Value()).unwrap_or(false));
            }
            if c.IsRepeatEnabled().unwrap_or(false) {
                let mode = info.AutoRepeatMode().and_then(|v| v.Value()).unwrap_or(Repeat::None);
                now.repeat = Some(match mode {
                    Repeat::Track => "track",
                    Repeat::List => "list",
                    _ => "off",
                }.into());
            }
        }
    }
    if let Ok(t) = session.GetTimelineProperties() {
        let ticks = |r: windows::core::Result<windows::Foundation::TimeSpan>| r.map(|t| t.Duration).unwrap_or(0);
        let (start, end) = (ticks(t.StartTime()), ticks(t.EndTime()));
        if end > start {
            let mut at = ticks(t.Position()) - start;
            // Spotify reports the position when it changes state, not as it
            // plays: carry it on from then while playing.
            if now.playing {
                if let Ok(updated) = t.LastUpdatedTime() {
                    at += (now_ticks() - updated.UniversalTime).max(0);
                }
            }
            let length = end - start;
            now.duration_ms = Some((length / 10_000) as u64);
            now.position_ms = Some((at.clamp(0, length) / 10_000) as u64);
        }
    }
    let Some(props) = session.TryGetMediaPropertiesAsync().ok().and_then(|op| op.join().ok()) else { return now };
    now.title = props.Title().map(|s| s.to_string()).unwrap_or_default();
    now.artist = props.Artist().map(|s| s.to_string()).unwrap_or_default();
    now.album = props.AlbumTitle().map(|s| s.to_string()).unwrap_or_default();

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

fn send_control(session: &Session, action: &str) -> Result<(), String> {
    let unknown = || format!("Unknown media action: {action}");
    let op = match action.split_once(':') {
        None => match action {
            "toggle" => session.TryTogglePlayPauseAsync(),
            "next" => session.TrySkipNextAsync(),
            "prev" => session.TrySkipPreviousAsync(),
            _ => return Err(unknown()),
        },
        Some(("seek", ms)) => {
            let ms: i64 = ms.parse().map_err(|_| unknown())?;
            // The timeline counts from its start, which is usually 0.
            let start = session.GetTimelineProperties().and_then(|t| t.StartTime()).map(|t| t.Duration).unwrap_or(0);
            session.TryChangePlaybackPositionAsync(start + ms.max(0) * 10_000)
        }
        Some(("shuffle", on)) => match on {
            "on" => session.TryChangeShuffleActiveAsync(true),
            "off" => session.TryChangeShuffleActiveAsync(false),
            _ => return Err(unknown()),
        },
        Some(("repeat", mode)) => session.TryChangeAutoRepeatModeAsync(match mode {
            "off" => Repeat::None,
            "list" => Repeat::List,
            "track" => Repeat::Track,
            _ => return Err(unknown()),
        }),
        _ => return Err(unknown()),
    };
    match op.and_then(|op| op.join()) {
        Ok(true) => Ok(()),
        _ => Err("Spotify didn't respond.".into()),
    }
}

#[cfg(test)]
mod probe {
    /// Prints what the widget would show (run with `--ignored --nocapture`).
    #[test]
    #[ignore]
    fn now_playing() {
        for _ in 0..2 {
            let now = super::spotify();
            println!("{} - {} playing={} art={}", now.title, now.artist, now.playing, now.art.is_some());
        }
    }
}

use crate::apps;

#[tauri::command]
pub(crate) async fn spotify_state() -> NowPlaying {
    tauri::async_runtime::spawn_blocking(spotify).await.unwrap_or_default()
}

#[tauri::command]
pub(crate) async fn spotify_control(action: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || control(&action)).await.map_err(|e| e.to_string())?
}

/// Bring Spotify up (or start it): its `spotify:` link does both.
#[tauri::command]
pub(crate) fn open_spotify() {
    apps::launch("spotify:");
}

//! Discord Rich Presence: "Using Arcbar" on your Discord profile, while
//! Settings › Dock › Show Arcbar on Discord is on (off by default).
//!
//! Talks to the Discord app on this PC through its local pipe
//! (\\.\pipe\discord-ipc-N), as every Rich Presence client does: a handshake
//! with Arcbar's Discord application id, then one SET_ACTIVITY. Nothing goes
//! over the network from Arcbar. Each message is a frame: opcode and length
//! (little-endian u32s), then JSON. Closing the pipe clears the presence.
//!
//! Discord may not be running, or may restart: a background thread keeps
//! trying every few seconds while it's on.

use serde_json::{json, Value};
use std::{
    fs::{File, OpenOptions},
    io::{Read, Write},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, OnceLock,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// Arcbar's application on discord.com/developers: its id names the
/// presence ("Arcbar"), and its Rich Presence art holds the "arcbar" image.
/// Empty: Rich Presence isn't available in this build.
pub const DISCORD_APP_ID: &str = "1392038765060689952";

/// How often to try again while Discord isn't there.
const RETRY: Duration = Duration::from_secs(10);
/// How often to check that Discord is still listening.
const HEARTBEAT: Duration = Duration::from_secs(20);

const OP_HANDSHAKE: u32 = 0;
const OP_FRAME: u32 = 1;

static ENABLED: AtomicBool = AtomicBool::new(false);
/// When Arcbar started, shown as "elapsed" on the presence.
static STARTED: OnceLock<u64> = OnceLock::new();
/// Wakes the thread at once when the setting changes.
static WAKE: Mutex<Option<std::sync::mpsc::Sender<()>>> = Mutex::new(None);

/// Whether this build can show a presence at all.
pub fn available() -> bool {
    !DISCORD_APP_ID.is_empty()
}

/// Turn the presence on or off (Settings, and once at start-up).
pub fn set_enabled(on: bool) {
    ENABLED.store(on && available(), Ordering::SeqCst);
    if let Some(wake) = WAKE.lock().unwrap().as_ref() {
        let _ = wake.send(());
    }
}

/// Start the background thread that keeps the presence up. Call once.
pub fn start(on: bool) {
    STARTED.get_or_init(|| SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0));
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    *WAKE.lock().unwrap() = Some(tx);
    set_enabled(on);
    thread::spawn(move || {
        let mut pipe: Option<File> = None;
        loop {
            let on = ENABLED.load(Ordering::SeqCst);
            if !on {
                pipe = None; // closing the pipe clears the presence
            } else if pipe.is_none() {
                pipe = connect().ok();
            } else if let Some(p) = pipe.as_mut() {
                // Still there? (A closed Discord makes this fail.) Read its
                // answer too, so nothing piles up in the pipe.
                if send(p, OP_FRAME, &activity_command()).and_then(|_| receive(p)).is_err() {
                    pipe = None;
                }
            }
            let wait = if on && pipe.is_none() { RETRY } else { HEARTBEAT };
            let _ = rx.recv_timeout(wait);
        }
    });
}

/// Open Discord's pipe, shake hands and set the activity.
fn connect() -> std::io::Result<File> {
    let mut last = std::io::Error::new(std::io::ErrorKind::NotFound, "Discord isn't running");
    for n in 0..10 {
        let path = format!(r"\\.\pipe\discord-ipc-{n}");
        match OpenOptions::new().read(true).write(true).open(&path) {
            Ok(mut pipe) => {
                send(&mut pipe, OP_HANDSHAKE, &json!({ "v": 1, "client_id": DISCORD_APP_ID }))?;
                let ready = receive(&mut pipe)?;
                if ready.get("evt").and_then(Value::as_str) != Some("READY") {
                    last = std::io::Error::other("Discord refused the handshake");
                    continue;
                }
                send(&mut pipe, OP_FRAME, &activity_command())?;
                let _ = receive(&mut pipe)?;
                return Ok(pipe);
            }
            Err(e) => last = e,
        }
    }
    Err(last)
}

/// What the profile shows: "Arcbar", "Using Arcbar", "A glass dock for
/// Windows", the logo, the time since Arcbar started and a link to it.
fn activity_command() -> Value {
    let version = env!("CARGO_PKG_VERSION");
    json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": std::process::id(),
            "activity": {
                "details": "Using Arcbar",
                "state": "A glass dock for Windows",
                "timestamps": { "start": STARTED.get().copied().unwrap_or(0) },
                "assets": {
                    "large_image": "arcbar",
                    "large_text": format!("Arcbar {version}"),
                },
                "buttons": [
                    { "label": "Get Arcbar", "url": "https://github.com/zRuvix/arcbar/releases/latest" }
                ],
            },
        },
        "nonce": format!("arcbar-{}", SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)),
    })
}

fn send(pipe: &mut File, op: u32, body: &Value) -> std::io::Result<()> {
    let data = serde_json::to_vec(body)?;
    let mut frame = Vec::with_capacity(8 + data.len());
    frame.extend_from_slice(&op.to_le_bytes());
    frame.extend_from_slice(&(data.len() as u32).to_le_bytes());
    frame.extend_from_slice(&data);
    pipe.write_all(&frame)?;
    pipe.flush()
}

fn receive(pipe: &mut File) -> std::io::Result<Value> {
    let mut head = [0u8; 8];
    pipe.read_exact(&mut head)?;
    let len = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
    if len > 64 * 1024 {
        return Err(std::io::Error::other("Discord sent an oversized frame"));
    }
    let mut body = vec![0u8; len];
    pipe.read_exact(&mut body)?;
    serde_json::from_slice(&body).map_err(std::io::Error::other)
}

#[tauri::command]
pub(crate) fn discord_presence_available() -> bool {
    available()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_are_opcode_length_then_json() {
        let body = json!({ "v": 1 });
        let data = serde_json::to_vec(&body).unwrap();
        let mut frame = Vec::new();
        frame.extend_from_slice(&OP_HANDSHAKE.to_le_bytes());
        frame.extend_from_slice(&(data.len() as u32).to_le_bytes());
        frame.extend_from_slice(&data);
        assert_eq!(&frame[0..4], &[0, 0, 0, 0]);
        assert_eq!(u32::from_le_bytes(frame[4..8].try_into().unwrap()) as usize, data.len());
    }

    #[test]
    fn the_presence_says_arcbar_and_links_to_it() {
        let cmd = activity_command();
        assert_eq!(cmd["cmd"], "SET_ACTIVITY");
        assert_eq!(cmd["args"]["activity"]["details"], "Using Arcbar");
        assert!(cmd["args"]["activity"]["buttons"][0]["url"].as_str().unwrap().starts_with("https://github.com/"));
    }

    /// Shows the presence on the Discord app running on this PC for a few
    /// seconds, then clears it (run with `--ignored --nocapture`).
    #[test]
    #[ignore]
    fn probe_presence() {
        STARTED.get_or_init(|| SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs());
        let mut pipe = connect().expect("couldn't reach Discord");
        println!("presence set; check your Discord profile");
        send(&mut pipe, OP_FRAME, &activity_command()).unwrap();
        println!("Discord answered: {}", receive(&mut pipe).unwrap());
        thread::sleep(Duration::from_secs(10));
        drop(pipe);
        println!("cleared");
    }
}

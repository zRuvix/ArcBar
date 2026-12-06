//! App notifications, read from Windows' own notification store.
//!
//! Every toast an app shows (and every unread badge a Store app sets) is
//! recorded by Windows in %LOCALAPPDATA%\Microsoft\Windows\Notifications\
//! wpndatabase.db, labelled with the sender's AppUserModelID. We watch that
//! database (read-only) and tell the bar which app just notified, so its icon
//! can blink and keep a red dot — for every app, whether or not it also
//! flashes its window (see shellhook.rs for that signal).

use std::{
    path::PathBuf,
    thread,
    time::{Duration, SystemTime},
};

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

/// Sent to the bar: who notified.
#[derive(Serialize, Clone)]
struct Notified {
    /// The sender's AppUserModelID, e.g. `Claude_pzs8sxrjxfjjc!Claude`.
    aumid: String,
    /// Some senders are named by their exe path instead ("{known-folder}\…\app.exe");
    /// that path, resolved, for matching by path.
    path: Option<String>,
}

const POLL: Duration = Duration::from_millis(700);

pub fn start(app: &AppHandle) {
    let Some(dir) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) else { return };
    let db = dir.join(r"Microsoft\Windows\Notifications\wpndatabase.db");
    let app = app.clone();
    thread::spawn(move || watch(&app, &db));
}

fn watch(app: &AppHandle, db: &PathBuf) {
    let wal = db.with_extension("db-wal");
    let mut conn: Option<Connection> = None;
    let mut last_order: Option<i64> = None;
    let mut last_stamp: Option<(SystemTime, SystemTime)> = None;
    loop {
        thread::sleep(POLL);
        // Only query when Windows has written something.
        let stamp = (modified(db), modified(&wal));
        if last_stamp == Some(stamp) {
            continue;
        }
        if conn.is_none() {
            conn = open(db);
        }
        let Some(c) = conn.as_ref() else { continue };
        match new_since(c, last_order) {
            Ok((order, fresh)) => {
                last_stamp = Some(stamp);
                // The first read only sets the starting point: old notifications don't badge.
                if last_order.is_some() {
                    for (n, toast) in fresh {
                        if let Some(note) = toast {
                            pop_up(app, note);
                        }
                        let _ = app.emit("app-notified", n);
                    }
                }
                last_order = Some(order);
            }
            Err(_) => conn = None, // reopen next time (file replaced, busy, …)
        }
    }
}

fn open(db: &PathBuf) -> Option<Connection> {
    let c = Connection::open_with_flags(
        db,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_URI,
    )
    .ok()?;
    let _ = c.busy_timeout(Duration::from_millis(200));
    Some(c)
}

/// A new toast while Arcbar's own toasts are on: show it, and make sure its
/// sender's Windows banners are off too (a new app's first one can slip by).
fn pop_up(app: &AppHandle, note: Note) {
    if !crate::system::banners::is_on() || crate::system::banners::exempt(&note.aumid) {
        return;
    }
    crate::system::banners::cover(&note.aumid);
    super::popup::send(app, "toasts", "toast", note);
}

/// Rows added since `after` (by insertion order). Returns the newest order and
/// the notifications worth a badge (toasts, and badges with a non-zero
/// value), each toast with its text for a pop-up.
fn new_since(c: &Connection, after: Option<i64>) -> rusqlite::Result<(i64, Vec<(Notified, Option<Note>)>)> {
    let newest: i64 = c.query_row("SELECT COALESCE(MAX([Order]), 0) FROM Notification", [], |r| r.get(0))?;
    let Some(after) = after else { return Ok((newest, Vec::new())) };
    if newest <= after {
        return Ok((newest, Vec::new()));
    }
    let mut stmt = c.prepare(
        "SELECT n.Type, h.PrimaryId, n.Payload, n.[Order], n.ArrivalTime FROM Notification n \
         JOIN NotificationHandler h ON n.HandlerId = h.RecordId \
         WHERE n.[Order] > ?1 ORDER BY n.[Order]",
    )?;
    let rows = stmt.query_map([after], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<Vec<u8>>>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, Option<i64>>(4)?,
        ))
    })?;
    let mut out: Vec<(Notified, Option<Note>)> = Vec::new();
    for row in rows.flatten() {
        let (kind, aumid, payload, order, arrival) = row;
        let wanted = match kind.as_str() {
            "toast" => true,
            "badge" => badge_is_set(payload.as_deref().unwrap_or_default()),
            _ => false,
        };
        // Text for a pop-up, read only while Arcbar's toasts are on.
        let toast = (kind == "toast" && crate::system::banners::is_on())
            .then(|| note(order, &aumid, payload.as_deref().unwrap_or_default(), arrival))
            .flatten();
        // One badge per app per batch; every toast pops up.
        let seen = out.iter().any(|(n, _)| n.aumid.eq_ignore_ascii_case(&aumid));
        if wanted && (!seen || toast.is_some()) {
            let path = (aumid.starts_with('{') || aumid.contains('\\'))
                .then(|| crate::system::tray::resolve_known_folder(&aumid))
                .flatten();
            out.push((Notified { aumid, path }, toast));
        }
    }
    Ok((newest, out))
}

/// `<badge value="3"/>` or a glyph like "newMessage" → set; "0" / "none" → cleared.
fn badge_is_set(payload: &[u8]) -> bool {
    let xml = String::from_utf8_lossy(payload);
    let Some(i) = xml.find("value=\"") else { return false };
    let value = xml[i + 7..].split('"').next().unwrap_or("");
    !matches!(value, "" | "0" | "none")
}

fn modified(p: &PathBuf) -> SystemTime {
    std::fs::metadata(p).and_then(|m| m.modified()).unwrap_or(SystemTime::UNIX_EPOCH)
}

// ---------------------------------------------------------------- Today panel

/// A notification as the Today panel lists it.
#[derive(Serialize, Clone)]
pub struct Note {
    /// Unique and increasing; the panel uses it to hide ones you cleared.
    pub order: i64,
    pub aumid: String,
    pub app: String,
    pub icon: Option<String>,
    pub title: String,
    pub body: String,
    /// Unix milliseconds.
    pub time: i64,
}

/// The newest notifications Windows still holds (what its own notification
/// centre would show), newest first.
pub fn recent(limit: usize) -> Vec<Note> {
    let Some(dir) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) else { return Vec::new() };
    let Some(c) = open(&dir.join(r"Microsoft\Windows\Notifications\wpndatabase.db")) else { return Vec::new() };
    let Ok(mut stmt) = c.prepare(
        "SELECT n.[Order], h.PrimaryId, n.Payload, n.ArrivalTime FROM Notification n \
         JOIN NotificationHandler h ON n.HandlerId = h.RecordId \
         WHERE n.Type = 'toast' ORDER BY n.ArrivalTime DESC LIMIT ?1",
    ) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([limit as i64], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<Vec<u8>>>(2)?,
            r.get::<_, Option<i64>>(3)?,
        ))
    }) else {
        return Vec::new();
    };
    rows.flatten()
        .filter_map(|(order, aumid, payload, arrival)| note(order, &aumid, &payload.unwrap_or_default(), arrival))
        .collect()
}

/// A toast's sender, icon and text; None if it has no text to show.
fn note(order: i64, aumid: &str, payload: &[u8], arrival: Option<i64>) -> Option<Note> {
    let texts = toast_texts(&String::from_utf8_lossy(payload));
    let mut it = texts.into_iter();
    let title = it.next()?;
    let body = it.collect::<Vec<_>>().join("\n");
    let (app, icon) = app_info(aumid);
    // FILETIME (100 ns since 1601) -> Unix ms.
    let time = arrival.map(|t| t / 10_000 - 11_644_473_600_000).unwrap_or(0);
    Some(Note { order, aumid: aumid.to_string(), app, icon, title, body, time })
}

/// Bring up the app a notification came from: focus a window it has open,
/// else start it through its AppUserModelID.
pub fn open_app(aumid: &str, windows: &[(isize, Option<String>)]) {
    if let Some((h, _)) = windows.iter().find(|(_, id)| id.as_deref().is_some_and(|i| i.eq_ignore_ascii_case(aumid))) {
        crate::apps::activate(*h);
        return;
    }
    match resolved_path(aumid) {
        Some(exe) => crate::apps::launch(&exe),
        None => crate::apps::launch(&format!("{}{aumid}", crate::apps::SHELL_APPS)),
    }
}

/// Senders named by exe path ("{known-folder}\…\app.exe") rather than an ID.
fn resolved_path(aumid: &str) -> Option<String> {
    (aumid.starts_with('{') || aumid.contains('\\')).then(|| crate::system::tray::resolve_known_folder(aumid)).flatten()
}

/// Display name and icon for a sender, cached.
fn app_info(aumid: &str) -> (String, Option<String>) {
    use std::{collections::HashMap, sync::{Mutex, OnceLock}};
    static CACHE: OnceLock<Mutex<HashMap<String, (String, Option<String>)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    if let Some(hit) = cache.lock().unwrap().get(aumid) {
        return hit.clone();
    }
    let info = match resolved_path(aumid) {
        Some(exe) => (crate::apps::display_name(&exe), crate::apps::icon(&exe)),
        None => {
            let shell = format!("{}{aumid}", crate::apps::SHELL_APPS);
            let name = crate::apps::shell_display_name(&shell)
                .unwrap_or_else(|| aumid.rsplit(['!', '.']).next().unwrap_or(aumid).to_string());
            (name, crate::apps::icon(&shell))
        }
    };
    cache.lock().unwrap().insert(aumid.to_string(), info.clone());
    info
}

/// The `<text>` lines of a toast, XML entities decoded.
fn toast_texts(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(i) = rest.find("<text") {
        rest = &rest[i + 5..];
        // `<text>` or `<text attr="…">`, not `<textBox`.
        if !rest.starts_with('>') && !rest.starts_with(' ') {
            continue;
        }
        let Some(open_end) = rest.find('>') else { break };
        if rest[..open_end].ends_with('/') {
            rest = &rest[open_end + 1..];
            continue;
        }
        let body = &rest[open_end + 1..];
        let Some(close) = body.find("</text>") else { break };
        let t = decode(body[..close].trim());
        if !t.is_empty() {
            out.push(t);
        }
        rest = &body[close + 7..];
    }
    out
}

fn decode(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

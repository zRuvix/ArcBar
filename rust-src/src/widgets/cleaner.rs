//! The Cleaner widget (widgets/builtin/Cleaner.tsx, widgets/panels/CleanerPanel.tsx):
//! finds what can safely go and takes it away. Windows' temp files, the
//! caches Node.js, Python, Rust and Go tools keep (they download again when
//! needed), and, inside folders you pick, the build folders projects rebuild:
//! `node_modules`, Rust's `target`, Python's caches.
//!
//! How it stays safe:
//! - Only what the last scan found can be cleaned: the page names items by
//!   id, and each id maps to paths this module found itself.
//! - Links and junctions are removed as links and never followed, in scans
//!   and in cleaning, so nothing outside the item is ever reached.
//! - A file in use (or otherwise locked) is skipped and counted.
//! - Temp files changed in the last day are left alone: an installer or a
//!   running program may still need them.
//! - A cache folder is only cleaned out, never removed, and only if it looks
//!   like what it should be (not a drive, not your home folder, not a link).

use std::{
    collections::HashMap,
    fs,
    os::windows::fs::MetadataExt,
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, WebviewWindow};

/// Project folders unused this long are ticked to begin with.
const STALE_DAYS: u64 = 30;
/// Temp files younger than this are left alone.
const TEMP_MIN_AGE: Duration = Duration::from_secs(24 * 60 * 60);
/// How deep to look inside a project folder you picked.
const MAX_DEPTH: usize = 12;
/// Most folders to open while looking for project junk (keeps a huge drive
/// from taking forever; what's found by then is still shown).
const MAX_DIRS: usize = 200_000;

const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
const FILE_ATTRIBUTE_READONLY: u32 = 0x1;
const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;

/// One thing that can be cleaned.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    id: String,
    /// "system" | "node" | "python" | "rust" | "other" | "projects".
    group: &'static str,
    label: String,
    /// Project junk only: "node_modules" | "target" | "python caches".
    kind: Option<&'static str>,
    /// Where it is (a folder), for the tooltip.
    detail: String,
    bytes: u64,
    files: u64,
    /// Project junk only: when it was last built or installed into (ms since 1970).
    last_used: Option<u64>,
    /// Ticked to begin with: caches and temp files, and project junk unused for `STALE_DAYS`.
    suggested: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    items: Vec<Item>,
    /// When the scan finished (ms since 1970).
    checked_at: u64,
    /// The project folders it looked in.
    roots: Vec<String>,
    /// Gave up looking in project folders before the end (`MAX_DIRS`).
    partial: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cleaned {
    freed: u64,
    /// Files left behind: in use, locked, or not ours to delete.
    skipped: u64,
    report: Report,
}

enum Mode {
    /// Empty the folder, keep it. With an age: only what's older than that.
    Contents(Option<Duration>),
    /// Remove the folder itself (project junk).
    Whole,
}

struct Target {
    paths: Vec<PathBuf>,
    mode: Mode,
}

/// The last scan, and what each of its items may delete.
static LAST: Mutex<Option<(Report, HashMap<String, Target>)>> = Mutex::new(None);
/// One scan or clean at a time (held on the blocking thread doing it).
static BUSY: Mutex<()> = Mutex::new(());

/* ------------------------------------------------------------------ places */

enum Base {
    Temp,
    Windows,
    LocalAppData,
    Home,
    CargoHome,
}

/// Where tools keep their caches on Windows.
const SPOTS: &[(&str, &str, &str, Base, &str)] = &[
    ("temp", "system", "Your temp files", Base::Temp, ""),
    ("windows-temp", "system", "Windows temp files", Base::Windows, "Temp"),
    ("crash-dumps", "system", "Crash dumps", Base::LocalAppData, "CrashDumps"),
    ("npm", "node", "npm cache", Base::LocalAppData, "npm-cache"),
    ("yarn", "node", "Yarn cache", Base::LocalAppData, r"Yarn\Cache"),
    ("pnpm", "node", "pnpm cache", Base::LocalAppData, "pnpm-cache"),
    ("bun", "node", "Bun cache", Base::Home, r".bun\install\cache"),
    ("pip", "python", "pip cache", Base::LocalAppData, r"pip\Cache"),
    ("uv", "python", "uv cache", Base::LocalAppData, r"uv\cache"),
    ("poetry", "python", "Poetry cache", Base::LocalAppData, r"pypoetry\Cache"),
    ("cargo-crates", "rust", "Downloaded crates", Base::CargoHome, r"registry\cache"),
    ("cargo-src", "rust", "Unpacked crate sources", Base::CargoHome, r"registry\src"),
    ("cargo-git", "rust", "Git dependency checkouts", Base::CargoHome, r"git\checkouts"),
    ("go-build", "other", "Go build cache", Base::LocalAppData, "go-build"),
];

fn env_dir(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn home() -> Option<PathBuf> {
    env_dir("USERPROFILE")
}

fn base_dir(base: &Base) -> Option<PathBuf> {
    match base {
        Base::Temp => env_dir("TEMP").or_else(|| env_dir("TMP")),
        Base::Windows => env_dir("SystemRoot").or_else(|| env_dir("windir")),
        Base::LocalAppData => env_dir("LOCALAPPDATA"),
        Base::Home => home(),
        Base::CargoHome => env_dir("CARGO_HOME").or_else(|| home().map(|h| h.join(".cargo"))),
    }
}

fn is_link(meta: &fs::Metadata) -> bool {
    meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

/// A cache folder we're willing to empty: a real folder (not a link), at
/// least three levels deep, and not your home or a drive. The temp folder
/// must also be called Temp or Tmp.
fn safe_spot(path: &Path, temp: bool) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else { return false };
    if !meta.is_dir() || is_link(&meta) {
        return false;
    }
    let depth = path.components().filter(|c| matches!(c, Component::Normal(_))).count();
    if depth < 2 || home().is_some_and(|h| same_path(&h, path)) {
        return false;
    }
    if temp {
        let name = path.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
        return name == "temp" || name == "tmp";
    }
    true
}

fn same_path(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().trim_end_matches('\\').eq_ignore_ascii_case(b.to_string_lossy().trim_end_matches('\\'))
}

/* ------------------------------------------------------------------ sizes */

fn ms(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn old_enough(meta: &fs::Metadata, min_age: Option<Duration>, now: SystemTime) -> bool {
    match min_age {
        None => true,
        Some(age) => meta.modified().ok().and_then(|m| now.duration_since(m).ok()).is_some_and(|d| d >= age),
    }
}

/// Bytes and files under `dir` that cleaning would take (links count as
/// nothing and aren't followed).
fn measure(dir: &Path, min_age: Option<Duration>, now: SystemTime) -> (u64, u64) {
    let (mut bytes, mut files) = (0, 0);
    let mut stack = vec![dir.to_path_buf()];
    while let Some(next) = stack.pop() {
        let Ok(entries) = fs::read_dir(&next) else { continue };
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            if is_link(&meta) {
                continue;
            }
            if meta.is_dir() {
                stack.push(entry.path());
            } else if old_enough(&meta, min_age, now) {
                bytes += meta.len();
                files += 1;
            }
        }
    }
    (bytes, files)
}

/// Measure many folders at once (`(key, folder, min age)`), summed per key.
/// Each folder's own subfolders become separate jobs shared by a few
/// threads, so one huge cache doesn't hold everything else up.
fn measure_all(jobs: Vec<(String, PathBuf, Option<Duration>)>, now: SystemTime) -> HashMap<String, (u64, u64)> {
    let totals: Mutex<HashMap<String, (u64, u64)>> = Mutex::new(HashMap::new());
    let add = |key: &str, bytes: u64, files: u64| {
        let mut totals = totals.lock().unwrap();
        let entry = totals.entry(key.to_string()).or_default();
        entry.0 += bytes;
        entry.1 += files;
    };
    // Split each folder one level down: its files counted here, its folders queued.
    let mut queue = Vec::new();
    for (key, dir, min_age) in jobs {
        add(&key, 0, 0);
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            if is_link(&meta) {
                continue;
            }
            if meta.is_dir() {
                queue.push((key.clone(), entry.path(), min_age));
            } else if old_enough(&meta, min_age, now) {
                add(&key, meta.len(), 1);
            }
        }
    }
    let queue = Mutex::new(queue);
    let workers = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(2, 8);
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| loop {
                let Some((key, dir, min_age)) = queue.lock().unwrap().pop() else { break };
                let (bytes, files) = measure(&dir, min_age, now);
                add(&key, bytes, files);
            });
        }
    });
    totals.into_inner().unwrap()
}

/// When a build folder was last written to: the newest of it and what's directly inside.
fn last_used(dir: &Path) -> Option<u64> {
    let mut newest = fs::symlink_metadata(dir).ok()?.modified().ok()?;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Ok(time) = entry.metadata().and_then(|m| m.modified()) {
                newest = newest.max(time);
            }
        }
    }
    Some(ms(newest))
}

/* ------------------------------------------------------------------ projects */

const PY_CACHES: &[&str] = &["__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache"];
/// Never looked inside: version control, environments, Windows' own folders.
const SKIP: &[&str] = &[".git", ".hg", ".svn", ".venv", "venv", "$recycle.bin", "system volume information", "appdata", "windows", "program files", "program files (x86)"];
const PY_PROJECT: &[&str] = &["pyproject.toml", "setup.py", "setup.cfg", "requirements.txt"];

#[derive(Debug, PartialEq)]
enum Junk {
    NodeModules,
    Target,
    PyCache,
}

/// What a folder is, judging by its name and its neighbours.
fn junk_kind(dir: &Path) -> Option<Junk> {
    let name = dir.file_name()?.to_string_lossy().to_lowercase();
    let parent = dir.parent()?;
    match name.as_str() {
        "node_modules" if parent.join("package.json").is_file() => Some(Junk::NodeModules),
        "target" if parent.join("Cargo.toml").is_file() => Some(Junk::Target),
        n if PY_CACHES.contains(&n) => Some(Junk::PyCache),
        _ => None,
    }
}

/// The project a Python cache belongs to: the nearest folder above it with a
/// Python project file, else the folder you picked's own child holding it.
fn py_project(cache: &Path, root: &Path) -> PathBuf {
    let mut at = cache.parent();
    while let Some(dir) = at {
        if !dir.starts_with(root) {
            break;
        }
        if PY_PROJECT.iter().any(|f| dir.join(f).is_file()) {
            return dir.to_path_buf();
        }
        at = dir.parent();
    }
    cache
        .strip_prefix(root)
        .ok()
        .and_then(|rel| rel.components().next())
        .map(|first| root.join(first.as_os_str()))
        .filter(|p| p != cache)
        .unwrap_or_else(|| root.to_path_buf())
}

struct Found {
    junk: Junk,
    path: PathBuf,
    root: PathBuf,
}

/// Walk a folder you picked for project junk. Returns whether it stopped early.
fn find_junk(root: &Path, found: &mut Vec<Found>, budget: &mut usize) -> bool {
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        if *budget == 0 {
            return true;
        }
        *budget -= 1;
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            if !meta.is_dir() || is_link(&meta) {
                continue;
            }
            let path = entry.path();
            if let Some(junk) = junk_kind(&path) {
                found.push(Found { junk, path, root: root.to_path_buf() });
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name == "node_modules" || SKIP.contains(&name.as_str()) || path.join("pyvenv.cfg").is_file() {
                continue;
            }
            if depth < MAX_DEPTH {
                stack.push((path, depth + 1));
            }
        }
    }
    false
}

fn folder_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.display().to_string())
}

/// A project as you'd find it: its path under the folder you picked
/// ("ATLAS › frontend"), so two "frontend" folders tell apart.
fn project_label(project: &Path, root: &Path) -> String {
    match project.strip_prefix(root) {
        Ok(rel) if rel.components().next().is_some() => {
            rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join(" › ")
        }
        _ => folder_name(project),
    }
}

/* ------------------------------------------------------------------ scan */

fn scan(roots: &[String]) -> (Report, HashMap<String, Target>) {
    let now = SystemTime::now();
    let mut items = Vec::new();
    let mut targets = HashMap::new();
    let mut jobs = Vec::new();

    for (id, group, label, base, rel) in SPOTS {
        let Some(base) = base_dir(base) else { continue };
        let path = if rel.is_empty() { base } else { base.join(rel) };
        let temp = matches!(*id, "temp" | "windows-temp");
        if !safe_spot(&path, temp) {
            continue;
        }
        let min_age = temp.then_some(TEMP_MIN_AGE);
        jobs.push(((*id).to_string(), path.clone(), min_age));
        items.push(Item {
            id: (*id).into(),
            group,
            label: (*label).into(),
            kind: None,
            detail: path.display().to_string(),
            bytes: 0,
            files: 0,
            last_used: None,
            suggested: true,
        });
        targets.insert((*id).to_string(), Target { paths: vec![path], mode: Mode::Contents(min_age) });
    }
    let sizes = measure_all(jobs, now);
    for item in &mut items {
        (item.bytes, item.files) = sizes.get(&item.id).copied().unwrap_or_default();
    }
    let (project_items, project_targets, kept_roots, partial) = scan_projects(roots, now);
    items.extend(project_items);
    targets.extend(project_targets);
    items.retain(|i| i.bytes > 0);
    let report = Report { items, checked_at: ms(SystemTime::now()), roots: kept_roots, partial };
    (report, targets)
}

/// Project junk in the folders you picked, biggest first.
fn scan_projects(roots: &[String], now: SystemTime) -> (Vec<Item>, HashMap<String, Target>, Vec<String>, bool) {
    let mut items = Vec::new();
    let mut targets = HashMap::new();
    let mut jobs = Vec::new();
    let mut found = Vec::new();
    let mut budget = MAX_DIRS;
    let mut partial = false;
    let mut kept_roots = Vec::new();
    for root in roots {
        let path = PathBuf::from(root);
        match fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_dir() => {}
            _ => continue,
        }
        kept_roots.push(root.clone());
        partial |= find_junk(&path, &mut found, &mut budget);
    }

    let stale_before = ms(now).saturating_sub(STALE_DAYS * 24 * 60 * 60 * 1000);
    // Python caches come in many small folders: one item per project.
    let mut py: HashMap<PathBuf, (PathBuf, Vec<PathBuf>)> = HashMap::new();
    for Found { junk, path, root } in found {
        match junk {
            Junk::PyCache => py.entry(py_project(&path, &root)).or_insert_with(|| (root.clone(), Vec::new())).1.push(path),
            Junk::NodeModules | Junk::Target => {
                let project = path.parent().map(Path::to_path_buf).unwrap_or_default();
                let used = last_used(&path);
                let id = format!("p:{}", path.display()).to_lowercase();
                items.push(Item {
                    id: id.clone(),
                    group: "projects",
                    label: project_label(&project, &root),
                    kind: Some(if junk == Junk::Target { "target" } else { "node_modules" }),
                    detail: path.display().to_string(),
                    bytes: 0,
                    files: 0,
                    last_used: used,
                    suggested: used.is_some_and(|t| t < stale_before),
                });
                jobs.push((id.clone(), path.clone(), None));
                targets.insert(id, Target { paths: vec![path], mode: Mode::Whole });
            }
        }
    }
    for (project, (root, caches)) in py {
        let used = caches.iter().filter_map(|c| last_used(c)).max();
        let id = format!("py:{}", project.display()).to_lowercase();
        items.push(Item {
            id: id.clone(),
            group: "projects",
            label: project_label(&project, &root),
            kind: Some("python caches"),
            detail: project.display().to_string(),
            bytes: 0,
            files: 0,
            last_used: used,
            // Tiny and rebuilt on the next run, so always fine to clear.
            suggested: true,
        });
        jobs.extend(caches.iter().map(|cache| (id.clone(), cache.clone(), None)));
        targets.insert(id, Target { paths: caches, mode: Mode::Whole });
    }
    let sizes = measure_all(jobs, now);
    for item in &mut items {
        (item.bytes, item.files) = sizes.get(&item.id).copied().unwrap_or_default();
    }

    items.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    (items, targets, kept_roots, partial)
}

/* ------------------------------------------------------------------ clean */

#[derive(Default)]
struct Tally {
    freed: u64,
    skipped: u64,
}

fn remove_file(path: &Path, meta: &fs::Metadata, tally: &mut Tally) -> bool {
    let len = meta.len();
    let mut done = fs::remove_file(path).is_ok();
    if !done && meta.file_attributes() & FILE_ATTRIBUTE_READONLY != 0 {
        // Read-only (git objects, some packages): clear it and try again.
        let mut perms = meta.permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perms.set_readonly(false);
        done = fs::set_permissions(path, perms).is_ok() && fs::remove_file(path).is_ok();
    }
    if done {
        tally.freed += len;
    } else {
        tally.skipped += 1;
    }
    done
}

/// Remove what's inside `dir` (older than `min_age`, if given). Returns
/// whether it's now empty.
fn empty_out(dir: &Path, min_age: Option<Duration>, now: SystemTime, tally: &mut Tally) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        tally.skipped += 1;
        return false;
    };
    let mut empty = true;
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            empty = false;
            continue;
        };
        if is_link(&meta) {
            // The link itself goes, never what it points to. (A junction or a
            // folder link reads as a link, not a folder: ask Windows which it is.)
            let folder = meta.file_attributes() & FILE_ATTRIBUTE_DIRECTORY != 0;
            let gone = if folder { fs::remove_dir(&path) } else { fs::remove_file(&path) };
            if gone.is_err() {
                empty = false;
            }
        } else if meta.is_dir() {
            // Judged by its age before we touch what's inside (that changes it).
            let old = old_enough(&meta, min_age, now);
            if !(empty_out(&path, min_age, now, tally) && old && fs::remove_dir(&path).is_ok()) {
                empty = false;
            }
        } else if !old_enough(&meta, min_age, now) || !remove_file(&path, &meta, tally) {
            empty = false;
        }
    }
    empty
}

fn clean_target(target: &Target, tally: &mut Tally) {
    let now = SystemTime::now();
    for path in &target.paths {
        let Ok(meta) = fs::symlink_metadata(path) else { continue };
        if is_link(&meta) || !meta.is_dir() {
            continue;
        }
        match target.mode {
            Mode::Contents(min_age) => {
                empty_out(path, min_age, now, tally);
            }
            Mode::Whole => {
                if empty_out(path, None, now, tally) {
                    let _ = fs::remove_dir(path);
                }
            }
        }
    }
}

/* ------------------------------------------------------------------ commands */

fn tell(app: &AppHandle) {
    let _ = app.emit("cleaner-updated", ());
}

/// Look again: the caches, and project junk in `roots` (folders you picked).
#[tauri::command]
pub async fn cleaner_scan(app: AppHandle, roots: Vec<String>) -> Result<Report, String> {
    let report = tauri::async_runtime::spawn_blocking(move || {
        let _busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
        let (report, targets) = scan(&roots);
        *LAST.lock().unwrap() = Some((report.clone(), targets));
        report
    })
    .await
    .map_err(|e| e.to_string())?;
    tell(&app);
    Ok(report)
}

/// The last scan, if there's been one since Arcbar started.
#[tauri::command]
pub fn cleaner_last() -> Option<Report> {
    LAST.lock().unwrap().as_ref().map(|(report, _)| report.clone())
}

/// Clean the items with these ids (from the last scan), then look again.
#[tauri::command]
pub async fn cleaner_clean(app: AppHandle, ids: Vec<String>) -> Result<Cleaned, String> {
    let cleaned = tauri::async_runtime::spawn_blocking(move || {
        let _busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
        let (chosen, roots) = {
            let mut last = LAST.lock().unwrap();
            let Some((report, targets)) = last.as_mut() else { return Err("Scan first.".to_string()) };
            let chosen: Vec<Target> = ids.iter().filter_map(|id| targets.remove(id)).collect();
            (chosen, report.roots.clone())
        };
        let mut tally = Tally::default();
        for target in &chosen {
            clean_target(target, &mut tally);
        }
        let (report, targets) = scan(&roots);
        *LAST.lock().unwrap() = Some((report.clone(), targets));
        Ok(Cleaned { freed: tally.freed, skipped: tally.skipped, report })
    })
    .await
    .map_err(|e| e.to_string())??;
    tell(&app);
    Ok(cleaned)
}

/// Windows' folder picker, over the window that asked. The folder, or None if cancelled.
#[tauri::command]
pub async fn cleaner_pick_folder(window: WebviewWindow) -> Option<String> {
    let owner = window.hwnd().ok().map(|h| h.0 as isize);
    tauri::async_runtime::spawn_blocking(move || pick_folder(owner)).await.ok().flatten()
}

fn pick_folder(owner: Option<isize>) -> Option<String> {
    use windows::{
        core::w,
        Win32::{
            Foundation::HWND,
            System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE},
            UI::Shell::{FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH},
        },
    };
    // SAFETY: COM on this thread only, set up and torn down here.
    unsafe {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        let picked = (|| {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
            let options = dialog.GetOptions().ok()?;
            dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM).ok()?;
            dialog.SetTitle(w!("Add a project folder for Cleaner")).ok()?;
            dialog.Show(owner.map(|h| HWND(h as _))).ok()?;
            let item = dialog.GetResult().ok()?;
            let name = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
            let path = name.to_string().ok();
            CoTaskMemFree(Some(name.0 as _));
            path
        })();
        if init.is_ok() {
            CoUninitialize();
        }
        picked
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("arcbar-cleaner-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn finds_project_junk_only_next_to_its_project_file() {
        let root = scratch("find");
        // A real Node project, a real Rust project, a stray "target" and a Python cache.
        fs::create_dir_all(root.join(r"web\node_modules\left-pad")).unwrap();
        fs::write(root.join(r"web\package.json"), "{}").unwrap();
        fs::write(root.join(r"web\node_modules\left-pad\index.js"), "x".repeat(100)).unwrap();
        fs::create_dir_all(root.join(r"crate\target\debug")).unwrap();
        fs::write(root.join(r"crate\Cargo.toml"), "").unwrap();
        fs::write(root.join(r"crate\target\debug\app.exe"), "y".repeat(50)).unwrap();
        fs::create_dir_all(root.join(r"photos\target")).unwrap();
        fs::write(root.join(r"photos\target\keep.jpg"), "z").unwrap();
        fs::create_dir_all(root.join(r"tool\pkg\__pycache__")).unwrap();
        fs::write(root.join(r"tool\pyproject.toml"), "").unwrap();
        fs::write(root.join(r"tool\pkg\__pycache__\m.pyc"), "p".repeat(10)).unwrap();

        let (projects, targets, roots, partial) = scan_projects(&[root.display().to_string()], SystemTime::now());
        assert_eq!((roots.len(), partial), (1, false));
        let kinds: Vec<_> = projects.iter().map(|i| (i.label.as_str(), i.kind.unwrap(), i.bytes)).collect();
        assert!(kinds.contains(&("web", "node_modules", 100)), "{kinds:?}");
        assert!(kinds.contains(&("crate", "target", 50)), "{kinds:?}");
        assert!(kinds.contains(&("tool", "python caches", 10)), "{kinds:?}");
        assert!(!kinds.iter().any(|(label, _, _)| *label == "photos"), "a target folder without Cargo.toml is not junk");
        assert_eq!(projects.len(), targets.len(), "each item maps to what it may delete");
        assert!(projects.iter().all(|i| targets.contains_key(&i.id)));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn cleaning_removes_the_folder_but_never_follows_a_link() {
        let root = scratch("clean");
        let outside = root.join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("precious.txt"), "keep me").unwrap();
        let junk = root.join(r"app\node_modules");
        fs::create_dir_all(junk.join("pkg")).unwrap();
        fs::write(root.join(r"app\package.json"), "{}").unwrap();
        fs::write(junk.join(r"pkg\a.js"), "1234").unwrap();
        // A junction inside the junk pointing outside it.
        let link = junk.join("linked");
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J", &link.display().to_string(), &outside.display().to_string()])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);

        assert!(made, "the test needs its junction");
        let mut tally = Tally::default();
        clean_target(&Target { paths: vec![junk.clone()], mode: Mode::Whole }, &mut tally);
        assert!(!junk.exists(), "the junk folder is gone");
        assert_eq!(tally.freed, 4);
        assert!(outside.join("precious.txt").exists(), "nothing behind the link was touched");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn temp_cleaning_leaves_young_files() {
        let root = scratch("temp");
        let dir = root.join("Temp");
        fs::create_dir_all(dir.join("installer")).unwrap();
        fs::write(dir.join("fresh.tmp"), "new").unwrap();
        fs::write(dir.join(r"installer\setup.msi"), "new").unwrap();
        let mut tally = Tally::default();
        clean_target(&Target { paths: vec![dir.clone()], mode: Mode::Contents(Some(TEMP_MIN_AGE)) }, &mut tally);
        assert!(dir.join("fresh.tmp").exists() && dir.join(r"installer\setup.msi").exists());
        assert_eq!(tally.freed, 0);
        assert_eq!(measure(&dir, Some(TEMP_MIN_AGE), SystemTime::now()), (0, 0));
        let _ = fs::remove_dir_all(&root);
    }

    /// Looks at this PC's real caches, and project folders under the
    /// CLEANER_ROOT folder if set (reads only), and prints what it finds:
    /// `cargo test --lib -- --ignored real_caches --nocapture`.
    #[test]
    #[ignore]
    fn real_caches() {
        let started = std::time::Instant::now();
        let roots: Vec<String> = std::env::var("CLEANER_ROOT").ok().into_iter().collect();
        let (report, targets) = scan(&roots);
        for item in &report.items {
            let what = item.kind.map(|k| format!("{} ({k})", item.label)).unwrap_or_else(|| item.label.clone());
            let suggested = if item.suggested { "ticked" } else { "" };
            println!("{what:<34} {:>10.1} MB {:>8} files {suggested:>7}  {}", item.bytes as f64 / 1e6, item.files, item.detail);
        }
        println!("partial: {}", report.partial);
        println!("scanned in {:?}", started.elapsed());
        assert!(report.items.iter().all(|i| targets.contains_key(&i.id)));
    }

    #[test]
    fn spots_refuse_drives_home_and_odd_temp_folders() {
        assert!(!safe_spot(Path::new(r"C:\"), false));
        if let Some(h) = home() {
            assert!(!safe_spot(&h, false));
        }
        let root = scratch("spot");
        let odd = root.join("NotTemp");
        fs::create_dir_all(&odd).unwrap();
        assert!(!safe_spot(&odd, true), "a temp folder must be called Temp or Tmp");
        assert!(safe_spot(&odd, false));
        let _ = fs::remove_dir_all(&root);
    }
}

//! Subscription limits from Genkai and Grok Build's own billing snapshots.

use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter};

const CACHE_TTL: Duration = Duration::from_secs(120);
const CLI_TIMEOUT: Duration = Duration::from_secs(30);
const CLI_BYTES: u64 = 256 * 1024;
const LOG_TAIL: u64 = 4 * 1024 * 1024;
const GROK_EVENT: &str = "billing: fetched credits config";
type LimitCache = Mutex<Option<(Instant, ProviderLimits)>>;
static CACHE: [LimitCache; 4] = [const { Mutex::new(None) }; 4];

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum LimitProvider {
    Claude,
    Codex,
    Grok,
    Antigravity,
}

impl LimitProvider {
    pub(crate) fn id(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::Grok => "grok",
            Self::Antigravity => "antigravity",
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct LimitWindow {
    label: String,
    used_percent: f64,
    resets_at: Option<String>,
    #[serde(default)]
    reset_since_snapshot: bool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderLimits {
    provider: String,
    plan: Option<String>,
    checked_at: Option<String>,
    #[serde(default)]
    windows: Vec<LimitWindow>,
    #[serde(default)]
    notes: Vec<String>,
    error: Option<String>,
}

impl ProviderLimits {
    fn unavailable(provider: &str, message: &str) -> Self {
        Self {
            provider: provider.into(),
            plan: None,
            checked_at: None,
            windows: Vec::new(),
            notes: Vec::new(),
            error: Some(message.into()),
        }
    }
}

fn user_home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").map(PathBuf::from)
}

fn genkai_path() -> Option<PathBuf> {
    let path = std::env::var_os("PATH");
    path.as_deref()
        .into_iter()
        .flat_map(std::env::split_paths)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("genkai.exe"))
        .chain(user_home().map(|home| home.join(".cargo/bin/genkai.exe")))
        .find(|path| path.is_absolute() && path.is_file())
}

fn genkai_output(executable: &Path, provider: &str) -> Result<Vec<u8>, &'static str> {
    let mut child = Command::new(executable)
        .args(["limits", "--json", "--no-color", "--provider", provider])
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Could not start Genkai.")?;
    let stdout = child.stdout.take().expect("Genkai stdout is piped");
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let read = stdout.take(CLI_BYTES + 1).read_to_end(&mut bytes);
        let _ = send.send(read.map(|_| bytes));
    });

    let deadline = Instant::now() + CLI_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return Err("Genkai could not read subscription limits."),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Genkai did not respond. Try refreshing.");
            }
        }
    }

    let output = receive
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .ok()
        .and_then(Result::ok)
        .filter(|bytes| bytes.len() as u64 <= CLI_BYTES)
        .ok_or("Could not read the Genkai response.")?;
    Ok(output)
}

fn genkai_limits(provider: &str) -> Result<ProviderLimits, &'static str> {
    let path = genkai_path().ok_or("Install Genkai and make genkai.exe available on PATH.")?;
    let records: Vec<ProviderLimits> = serde_json::from_slice(&genkai_output(&path, provider)?)
        .map_err(|_| "Genkai returned an unreadable limits response.")?;
    records.into_iter().find(|record| record.provider == provider)
        .ok_or("No subscription limits reported by Genkai.")
}

fn grok_snapshot(bytes: &[u8]) -> Option<ProviderLimits> {
    let log = String::from_utf8_lossy(bytes);
    log.lines()
        .rev()
        .filter(|line| line.contains(GROK_EVENT))
        .find_map(|line| {
            let event: Value = serde_json::from_str(line).ok()?;
            if event["msg"].as_str()? != GROK_EVENT {
                return None;
            }
            let ctx = &event["ctx"];
            let config = &ctx["config"];
            let used_percent = config["creditUsagePercent"].as_f64().or_else(|| {
                let limit = config.pointer("/monthlyLimit/val")?.as_f64()?;
                let used = config["used"].as_object()?;
                let used = used.get("val").map_or(Some(0.0), Value::as_f64)?;
                (limit > 0.0).then_some(used / limit * 100.0)
            })?;
            if !used_percent.is_finite() || used_percent < 0.0 {
                return None;
            }
            let period = &config["currentPeriod"];
            let label = match period["type"].as_str() {
                Some("USAGE_PERIOD_TYPE_WEEKLY") => "Weekly",
                Some("USAGE_PERIOD_TYPE_MONTHLY") => "Monthly",
                _ if config["monthlyLimit"].is_object() => "Monthly",
                _ => "Subscription",
            };
            Some(ProviderLimits {
                provider: "grok".into(),
                plan: ctx["subscriptionTier"].as_str().map(str::to_owned),
                checked_at: event["ts"].as_str().map(str::to_owned),
                windows: vec![LimitWindow {
                    label: label.into(),
                    used_percent: used_percent.clamp(0.0, 100.0),
                    resets_at: period["end"]
                        .as_str()
                        .or_else(|| config["billingPeriodEnd"].as_str())
                        .map(str::to_owned),
                    reset_since_snapshot: false,
                }],
                notes: Vec::new(),
                error: None,
            })
        })
}

fn grok_limits() -> ProviderLimits {
    let snapshot = || -> Option<ProviderLimits> {
        let home = std::env::var_os("GROK_HOME")
            .map(PathBuf::from)
            .or_else(|| user_home().map(|home| home.join(".grok")))?;
        let mut log = File::open(home.join("logs").join("unified.jsonl")).ok()?;
        let start = log.metadata().ok()?.len().saturating_sub(LOG_TAIL);
        log.seek(SeekFrom::Start(start)).ok()?;
        let mut tail = Vec::new();
        log.take(LOG_TAIL).read_to_end(&mut tail).ok()?;
        grok_snapshot(&tail)
    };
    snapshot().unwrap_or_else(|| {
        ProviderLimits::unavailable(
            "grok",
            "Run /usage in Grok Build, then refresh to read its billing snapshot.",
        )
    })
}

fn load_limit(provider: LimitProvider, refresh: bool) -> ProviderLimits {
    let mut cache = CACHE[provider as usize].lock().unwrap();
    let max_age = if refresh {
        Duration::from_secs(3)
    } else {
        CACHE_TTL
    };
    if let Some((updated, data)) = &*cache
        && updated.elapsed() < max_age
    {
        return data.clone();
    }

    let data = match provider {
        LimitProvider::Grok => grok_limits(),
        _ => genkai_limits(provider.id())
            .unwrap_or_else(|error| ProviderLimits::unavailable(provider.id(), error)),
    };
    *cache = Some((Instant::now(), data.clone()));
    data
}

#[tauri::command]
pub(crate) async fn get_ai_limit(
    app: AppHandle,
    provider: LimitProvider,
    refresh: Option<bool>,
) -> Result<ProviderLimits, String> {
    let refresh = refresh.unwrap_or(false);
    let data = tauri::async_runtime::spawn_blocking(move || load_limit(provider, refresh))
        .await
        .map_err(|_| "Could not load AI limits.")?;
    if refresh {
        let _ = app.emit_to("bar", "ai-limit-updated", provider.id());
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grok_reads_the_latest_valid_billing_event() {
        let log = br#"
{"ts":"2026-12-01T00:00:00Z","msg":"billing: fetched credits config","ctx":{"config":{"creditUsagePercent":12}}}
{"ts":"2026-12-03T00:00:00Z","msg":"billing: fetched credits config","ctx":{"subscriptionTier":"SuperGrok","config":{"creditUsagePercent":42,"currentPeriod":{"type":"USAGE_PERIOD_TYPE_WEEKLY","end":"2026-12-10T00:00:00Z"}}}}
{"msg":"billing: fetched credits config","ctx":{"config":{}}}
{"msg":"billing: fetched credits config","ctx":
"#;
        let data = grok_snapshot(log).unwrap();
        assert_eq!(data.checked_at.as_deref(), Some("2026-12-03T00:00:00Z"));
        assert_eq!(data.windows[0].label, "Weekly");
        assert_eq!(data.windows[0].used_percent, 42.0);
        assert_eq!(
            data.windows[0].resets_at.as_deref(),
            Some("2026-12-10T00:00:00Z")
        );
    }

    #[test]
    fn grok_supports_legacy_cents_without_inventing_missing_usage() {
        let log = br#"{"msg":"billing: fetched credits config","ctx":{"config":{"monthlyLimit":{"val":800},"used":{"val":200}}}}"#;
        let data = grok_snapshot(log).unwrap();
        assert_eq!(data.windows[0].used_percent, 25.0);
        let incomplete = br#"{"msg":"billing: fetched credits config","ctx":{"config":{"monthlyLimit":{"val":800}}}}"#;
        assert!(grok_snapshot(incomplete).is_none());
    }
}

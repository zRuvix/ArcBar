import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { I } from "./lib/icons";
import { usePoll, type WidgetKind } from "./lib/hooks";

/** Now playing in Spotify (media.rs `NowPlaying`). */
type NowPlaying = {
  active: boolean;
  title: string;
  artist: string;
  playing: boolean;
  art: string | null;
  can_prev: boolean;
  can_next: boolean;
};

/** Spotify's mark: a green disc with three sound arcs. */
export function SpotifyLogo({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <circle cx="12" cy="12" r="12" fill="#1ed760" />
      <g fill="none" stroke="#000" strokeLinecap="round">
        <path d="M6.2 9.1c3.9-1.2 8.4-.9 11.7 1" strokeWidth="2" />
        <path d="M6.9 12.4c3.2-.9 6.8-.6 9.6 1" strokeWidth="1.7" />
        <path d="M7.5 15.4c2.6-.7 5.3-.5 7.6.8" strokeWidth="1.4" />
      </g>
    </svg>
  );
}

/**
 * The song Spotify is playing, read from Windows' media controls: cover,
 * title and artist (click to open Spotify), then previous / play / next.
 * With nothing playing it's just the logo, which opens Spotify.
 */
/** Sample data for the Settings previews: they never poll or animate. */
const DEMO_SONG: NowPlaying = {
  active: true,
  title: "Song title",
  artist: "Artist",
  playing: true,
  art: null,
  can_prev: true,
  can_next: true,
};

export function SpotifyWidget({ demo }: WidgetProps) {
  const [tick, setTick] = useState(0);
  const polled = usePoll<NowPlaying>(demo ? null : "spotify_state", 1500, tick);
  const now = demo ? DEMO_SONG : polled;
  const [busy, setBusy] = useState(false);
  const open = () => invoke("open_spotify");
  const control = (action: "prev" | "toggle" | "next") => {
    setBusy(true);
    invoke("spotify_control", { action })
      .catch(() => {})
      .finally(() => {
        setBusy(false);
        // Spotify updates its session a beat after the command.
        setTick((t) => t + 1);
        window.setTimeout(() => setTick((t) => t + 1), 400);
      });
  };

  if (!now?.active) {
    return (
      <button className="cell spotify is-button is-idle" title="Open Spotify" onClick={open}>
        <SpotifyLogo size={26} />
        <span className="spotify-idle">Spotify</span>
      </button>
    );
  }

  return (
    <div className={`cell spotify${now.playing ? " is-playing" : ""}`}>
      <button className="spotify-now" title={`${now.title} · ${now.artist}\nOpen Spotify`} onClick={open}>
        {now.art ? (
          <img className="spotify-art" src={now.art} alt="" draggable={false} />
        ) : (
          <span className="spotify-art spotify-art--empty">
            <SpotifyLogo size={22} />
          </span>
        )}
        <span className="spotify-text">
          <span className="spotify-title">{now.title || "Spotify"}</span>
          <span className="spotify-artist">{now.artist}</span>
        </span>
      </button>
      <div className="spotify-controls">
        <button title="Previous" disabled={busy || !now.can_prev} onClick={() => control("prev")}>
          <I.Prev size={14} />
        </button>
        <button className="spotify-play" title={now.playing ? "Pause" : "Play"} disabled={busy} onClick={() => control("toggle")}>
          {now.playing ? <I.Pause size={18} /> : <I.Play size={18} />}
        </button>
        <button title="Next" disabled={busy || !now.can_next} onClick={() => control("next")}>
          <I.Next size={14} />
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- system stats */

type Stats = { cpu: number; mem: number; mem_used_gb: number; mem_total_gb: number };
const DEMO_STATS: Stats = { cpu: 23, mem: 62, mem_used_gb: 9.9, mem_total_gb: 16 };

/** One row: label, a thin bar filled to `pct`, the number. Amber, then red, when high. */
function StatRow({ label, pct }: { label: string; pct: number }) {
  const p = Math.min(100, Math.max(0, pct));
  const level = p >= 90 ? " is-hot" : p >= 75 ? " is-warm" : "";
  return (
    <span className={`stat-row${level}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-bar">
        <span style={{ width: `${p}%` }} />
      </span>
      <span className="stat-num">{Math.round(p)}%</span>
    </span>
  );
}

/** CPU over memory, as two thin bars. Click: Task Manager. */
export function SystemWidget({ demo }: WidgetProps) {
  const polled = usePoll<Stats>(demo ? null : "sys_stats", 2000);
  const s = demo ? DEMO_STATS : polled;
  return (
    <button
      className="cell widget-pill sys is-button"
      title={
        s
          ? `CPU ${Math.round(s.cpu)}%
Memory ${s.mem_used_gb.toFixed(1)} of ${s.mem_total_gb.toFixed(1)} GB
Open Task Manager`
          : "Open Task Manager"
      }
      onClick={() => !demo && invoke("open_task_manager")}
    >
      <StatRow label="CPU" pct={s?.cpu ?? 0} />
      <StatRow label="RAM" pct={s?.mem ?? 0} />
    </button>
  );
}

/* ------------------------------------------------------------- network speed */

type NetSpeed = { down: number; up: number };

/** 1234567 → "1.2 MB/s"; under 1 KB/s shows as "0 KB/s". */
function rate(bytes: number) {
  const kb = bytes / 1024;
  if (kb < 1000) return `${kb < 10 ? kb.toFixed(1).replace(/\.0$/, "") : Math.round(kb)} KB/s`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB/s`;
}

/** Download over upload, updated every second. */
export function NetworkWidget({ demo }: WidgetProps) {
  const polled = usePoll<NetSpeed>(demo ? null : "net_speed", 1000);
  const n = demo ? { down: 1.6 * 1024, up: 0.3 * 1024 } : polled;
  return (
    <div className="cell widget-pill net" title="Network speed (all connected adapters)">
      <span className="net-row">
        <I.Download size={13} className="net-down" />
        <span className="net-val">{rate(n?.down ?? 0)}</span>
      </span>
      <span className="net-row">
        <I.Upload size={13} className="net-up" />
        <span className="net-val">{rate(n?.up ?? 0)}</span>
      </span>
    </div>
  );
}

/* ------------------------------------------------------------- focus timer */

/** Saved in localStorage, so the bar and the Settings preview share one
 *  timer (a change in one window fires `storage` in the others). */
type Focus = { minutes: number; running: boolean; endsAt: number; left: number };
const FOCUS_KEY = "arcbar.focus";
const IDLE: Focus = { minutes: 25, running: false, endsAt: 0, left: 25 * 60_000 };

function readFocus(): Focus {
  try {
    return { ...IDLE, ...JSON.parse(localStorage.getItem(FOCUS_KEY) ?? "") };
  } catch {
    return IDLE;
  }
}

/** A soft two-note chime when a focus session ends. */
function chime() {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((hz, i) => {
      const t = ctx.currentTime + i * 0.22;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.65);
    });
    window.setTimeout(() => ctx.close(), 1500);
  } catch {
    /* no audio: the ring still shows it's done */
  }
}

/**
 * A Pomodoro timer: a ring that empties as the time runs out, the time left
 * beside it. Click starts or pauses; while it's stopped, scroll to change the
 * length (5–90 min) and the small button resets it. A chime plays at the end.
 */
export function FocusWidget({ demo }: WidgetProps) {
  return demo ? <FocusPreview /> : <FocusTimer />;
}

/** The timer at rest, for the Settings preview: no timers or listeners. */
function FocusPreview() {
  return (
    <div className="cell widget-pill focus">
      <span className="focus-main">
        <span className="focus-ring">
          <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden>
            <circle className="meter-track" cx="18" cy="18" r="15" />
            <circle className="focus-fill" cx="18" cy="18" r="15" strokeDasharray={94.25} strokeDashoffset={0} />
          </svg>
          <span className="focus-icon">
            <I.Play size={13} />
          </span>
        </span>
        <span className="focus-text">
          <span className="focus-time">25:00</span>
          <span className="focus-label">25 min</span>
        </span>
      </span>
    </div>
  );
}

function FocusTimer() {
  const [focus, setFocusState] = useState<Focus>(readFocus);
  const [now, setNow] = useState(Date.now());
  const el = useRef<HTMLDivElement>(null);
  const set = (next: Focus) => {
    localStorage.setItem(FOCUS_KEY, JSON.stringify(next));
    setFocusState(next);
  };

  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === FOCUS_KEY && setFocusState(readFocus());
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  useEffect(() => {
    if (!focus.running) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [focus.running]);

  const total = focus.minutes * 60_000;
  const left = focus.running ? Math.max(0, focus.endsAt - now) : focus.left;
  const done = focus.running && left === 0;

  // The end: stop, and chime once — from the bar only, not the Settings preview.
  useEffect(() => {
    if (!done) return;
    set({ ...focus, running: false, left: 0 });
    let label = "bar";
    try {
      label = getCurrentWindow().label;
    } catch {
      /* outside Tauri */
    }
    // Not if it ran out while Arcbar was closed.
    if (label === "bar" && Date.now() - focus.endsAt < 5000) chime();
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scroll to change the length while it's stopped and untouched.
  const fresh = !focus.running && focus.left === total;
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const onWheel = (e: WheelEvent) => {
      if (!fresh || !e.deltaY) return;
      e.preventDefault();
      const minutes = Math.min(90, Math.max(5, focus.minutes + (e.deltaY < 0 ? 5 : -5)));
      set({ ...focus, minutes, left: minutes * 60_000 });
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  });

  const toggle = () => {
    if (focus.left === 0) return set({ ...focus, left: total }); // finished: back to the start
    if (focus.running) set({ ...focus, running: false, left });
    else set({ ...focus, running: true, endsAt: Date.now() + focus.left });
  };
  const reset = () => set({ ...focus, running: false, left: total });

  const secs = Math.ceil(left / 1000);
  const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  const r = 15;
  const c = 2 * Math.PI * r;
  const finished = focus.left === 0 && !focus.running;
  const state = finished ? " is-done" : focus.running ? " is-running" : "";

  return (
    <div ref={el} className={`cell widget-pill focus${state}`}>
      <button
        className="focus-main"
        title={
          finished
            ? "Done. Click to start over"
            : focus.running
              ? "Pause"
              : fresh
                ? `Start ${focus.minutes} min focus (scroll to change)`
                : "Resume"
        }
        onClick={toggle}
      >
        <span className="focus-ring">
          <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden>
            <circle className="meter-track" cx="18" cy="18" r={r} />
            <circle
              className="focus-fill"
              cx="18"
              cy="18"
              r={r}
              strokeDasharray={c}
              strokeDashoffset={c * (1 - left / total)}
            />
          </svg>
          <span className="focus-icon">
            {focus.running ? <I.Pause size={13} /> : <I.Play size={13} />}
          </span>
        </span>
        <span className="focus-text">
          <span className="focus-time">{finished ? "Done" : time}</span>
          <span className="focus-label">{focus.running ? "Focus" : fresh ? `${focus.minutes} min` : "Paused"}</span>
        </span>
      </button>
      {!focus.running && !fresh && (
        <button className="focus-reset" title="Reset" onClick={reset}>
          <I.Close size={12} />
        </button>
      )}
    </div>
  );
}

/** `demo`: a still preview with sample data (Settings): no polling, timers or motion. */
export type WidgetProps = { demo?: boolean };

export const WIDGET_VIEWS: Record<WidgetKind, (props: WidgetProps) => React.JSX.Element> = {
  spotify: SpotifyWidget,
  system: SystemWidget,
  network: NetworkWidget,
  focus: FocusWidget,
};

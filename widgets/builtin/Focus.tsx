import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { I } from "../../tauri-src/shared/icons";
import type { WidgetProps } from "../types";

/** Saved in localStorage, so the bar and the Settings preview share one
 *  timer (a change in one window fires `storage` in the others). */
type Focus = { minutes: number; running: boolean; endsAt: number; left: number };
const FOCUS_KEY = new URLSearchParams(location.search).get("sim") === "1" ? "arcbar.sim.focus" : "arcbar.focus";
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

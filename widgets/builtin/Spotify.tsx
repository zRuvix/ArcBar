import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { I } from "../../tauri-src/shared/icons";
import { usePoll } from "../../tauri-src/shared/hooks";
import type { WidgetProps } from "../types";

/** Now playing in Spotify (media.rs `NowPlaying`). */
export type NowPlaying = {
  active: boolean;
  title: string;
  artist: string;
  playing: boolean;
  art: string | null;
  can_prev: boolean;
  can_next: boolean;
  album?: string;
  /** Where the song is, in ms, when this was read; null if Spotify doesn't say. */
  position_ms?: number | null;
  duration_ms?: number | null;
  can_seek?: boolean;
  /** null: Spotify doesn't let Windows change it. */
  shuffle?: boolean | null;
  repeat?: "off" | "list" | "track" | null;
};

/** media.rs `control`: a button, or a seek / shuffle / repeat change. */
export type SpotifyAction =
  | "prev"
  | "toggle"
  | "next"
  | `seek:${number}`
  | `shuffle:${"on" | "off"}`
  | `repeat:${"off" | "list" | "track"}`;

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

export function useSpotifyPlayback(enabled: boolean) {
  const [tick, setTick] = useState(0);
  const now = usePoll<NowPlaying>(enabled ? "spotify_state" : null, 1500, tick);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refreshTimer = useRef(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(refreshTimer.current);
    };
  }, []);

  async function control(action: SpotifyAction) {
    setBusy(true);
    setError("");
    try {
      await invoke("spotify_control", { action });
    } catch (error) {
      if (mounted.current) setError(String(error));
    } finally {
      if (mounted.current) {
        setBusy(false);
        // Spotify updates its session a beat after the command.
        setTick((t) => t + 1);
        window.clearTimeout(refreshTimer.current);
        refreshTimer.current = window.setTimeout(() => setTick((t) => t + 1), 400);
      }
    }
  }

  return { now, busy, control, error };
}

export function SpotifyControls({ now, busy, onControl }: {
  now: NowPlaying;
  busy: boolean;
  onControl: (action: SpotifyAction) => void;
}) {
  return (
    <div className="spotify-controls">
      <button title="Previous" aria-label="Previous track" disabled={busy || !now.can_prev} onClick={() => onControl("prev")}>
        <I.Prev size={14} />
      </button>
      <button className="spotify-play" title={now.playing ? "Pause" : "Play"} aria-label={now.playing ? "Pause" : "Play"} disabled={busy} onClick={() => onControl("toggle")}>
        {now.playing ? <I.Pause size={18} /> : <I.Play size={18} />}
      </button>
      <button title="Next" aria-label="Next track" disabled={busy || !now.can_next} onClick={() => onControl("next")}>
        <I.Next size={14} />
      </button>
    </div>
  );
}

export function SpotifyWidget({ demo }: WidgetProps) {
  const { now: polled, busy, control } = useSpotifyPlayback(!demo && isTauri());
  const now = demo ? DEMO_SONG : polled;
  const open = () => {
    if (!demo) void invoke("toggle_widget_panel", { panel: "spotify" }).catch(() => {});
  };

  // One pill for both states, so opening Spotify grows it from the logo to
  // the song (widgets.css), and its contents settle in as it opens. A new
  // song swaps in its art and title with the same motion.
  const active = !!now?.active;
  return (
    <div className={`cell widget-pill spotify${active ? "" : " is-idle is-button"}${now?.playing ? " is-playing" : ""}`}>
      {!active || !now ? (
        <button
          className="spotify-idle"
          title="Open Spotify controls"
          aria-label="Open Spotify controls"
          aria-haspopup="dialog"
          onClick={open}
        >
          <SpotifyLogo size={40} />
        </button>
      ) : (
        <>
          <button className="spotify-now" title={`${now.title} · ${now.artist}\nOpen Spotify controls`} aria-haspopup="dialog" onClick={open}>
            {/* Keyed by the song: a new one plays its entrance again. */}
            <span key={`${now.title}\u0000${now.artist}`} className="spotify-track">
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
            </span>
          </button>
          <SpotifyControls now={now} busy={busy} onControl={(action) => { if (!demo) void control(action); }} />
        </>
      )}
    </div>
  );
}

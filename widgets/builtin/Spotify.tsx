import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { I } from "../../tauri-src/shared/icons";
import { usePoll } from "../../tauri-src/shared/hooks";
import type { WidgetProps } from "../types";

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
function SpotifyLogo({ size = 24 }: { size?: number }) {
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

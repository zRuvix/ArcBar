import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, Slider } from "glisse";
import { I } from "../../tauri-src/shared/icons";
import { useEvent } from "../../tauri-src/shared/hooks";
import { WidgetPanel } from "../../tauri-src/panels/widgets/WidgetPanel";
import { SpotifyLogo, useSpotifyPlayback, type NowPlaying, type SpotifyAction } from "../builtin/Spotify";
import "../widgets.css";
import "./SpotifyPanel.css";

/** One app in the volume mixer (sound.rs `AppVolume`). */
type AppVolume = { key: string; name: string; icon: string | null; volume: number; muted: boolean };

/**
 * The Spotify panel (click the Spotify widget), as compact as the AI limits
 * panel: the usual header, then one card with the song.
 *
 * The card: the cover, the title (scrolling when it's too long) and
 * artist, a slim timeline with the times at its ends, and one row of
 * controls: shuffle, previous, play, next, repeat, and Spotify's volume,
 * which opens out of its speaker when you point at it.
 *
 * A new song drops its cover in with the toasts' squash and stretch, and its
 * words slide in after it; pausing dims the cover and settles it back.
 *
 * Its size is yours: drag the grip in its corner. Narrow, it's the compact
 * card; wide, the cover goes big on top (a container query in the CSS).
 */
export default function SpotifyPanel() {
  const [focused, setFocused] = useState(false);
  useEvent("tauri://focus", () => setFocused(true));
  useEvent("tauri://blur", () => setFocused(false));
  const { now, busy, control, error } = useSpotifyPlayback(focused);
  const send = (action: SpotifyAction) => void control(action);
  const song = now?.active ? now : null;
  const songKey = song ? `${song.title}\u0000${song.artist}` : "";

  return (
    <WidgetPanel
      panel="spotify"
      title="Spotify"
      className="sp"
      logo={
        <span className="sp-logo">
          <SpotifyLogo size={22} />
        </span>
      }
      actions={
        <>
          <Equalizer playing={!!song?.playing} />
          <Button
            size="sm"
            className="sp-head-btn"
            title="Open Spotify"
            aria-label="Open Spotify"
            icon={<I.Open size={15} />}
            onClick={() => void invoke("open_spotify").catch(() => {})}
          />
        </>
      }
    >
      {song ? (
        <section className={`sp-card${song.playing ? " is-playing" : ""}`}>
          <div className="sp-now">
            <Cover song={song} songKey={songKey} />
            <div className="sp-meta" key={songKey}>
              <Marquee className="sp-title" text={song.title || "Spotify"} />
              <span className="sp-sub">
                {song.artist}
                {song.album && song.album !== song.title && <span className="sp-album"> · {song.album}</span>}
              </span>
            </div>
          </div>

          <Timeline song={song} songKey={songKey} onSeek={(ms) => send(`seek:${Math.round(ms)}`)} />

          <div className="sp-controls">
            <Button
              size="sm"
              className={`sp-mode${song.shuffle ? " is-on" : ""}`}
              title={song.shuffle == null ? "Spotify doesn't allow shuffle from here" : song.shuffle ? "Shuffle is on" : "Shuffle"}
              aria-label="Shuffle"
              aria-pressed={!!song.shuffle}
              disabled={busy || song.shuffle == null}
              icon={<I.Shuffle size={15} />}
              onClick={() => send(`shuffle:${song.shuffle ? "off" : "on"}`)}
            />
            <Button
              size="md"
              title="Previous"
              aria-label="Previous track"
              disabled={busy || !song.can_prev}
              icon={<I.Prev size={17} />}
              onClick={() => send("prev")}
            />
            <Button
              size="lg"
              variant="filled"
              tint="#1ed760"
              className="sp-play"
              title={song.playing ? "Pause" : "Play"}
              aria-label={song.playing ? "Pause" : "Play"}
              disabled={busy}
              icon={
                <span className="sp-play-icon" key={song.playing ? "pause" : "play"}>
                  {song.playing ? <I.Pause size={19} /> : <I.Play size={19} />}
                </span>
              }
              onClick={() => send("toggle")}
            />
            <Button
              size="md"
              title="Next"
              aria-label="Next track"
              disabled={busy || !song.can_next}
              icon={<I.Next size={17} />}
              onClick={() => send("next")}
            />
            <Button
              size="sm"
              className={`sp-mode${song.repeat && song.repeat !== "off" ? " is-on" : ""}`}
              title={
                song.repeat == null
                  ? "Spotify doesn't allow repeat from here"
                  : song.repeat === "track"
                    ? "Repeating this song"
                    : song.repeat === "list"
                      ? "Repeating all"
                      : "Repeat"
              }
              aria-label="Repeat"
              aria-pressed={!!song.repeat && song.repeat !== "off"}
              disabled={busy || song.repeat == null}
              icon={song.repeat === "track" ? <I.RepeatOne size={15} /> : <I.Repeat size={15} />}
              // Off → all → this song → off, as in Spotify.
              onClick={() => send(`repeat:${song.repeat === "off" ? "list" : song.repeat === "list" ? "track" : "off"}`)}
            />
            <span className="sp-fill" />
            <SpotifyVolume active={focused} />
          </div>
        </section>
      ) : (
        <section className="sp-card sp-empty">
          <span className="sp-empty-logo">
            <SpotifyLogo size={34} />
          </span>
          <span className="sp-empty-text">
            <b>{now ? "Nothing playing" : "Looking for Spotify…"}</b>
            <span>{now ? "Play something and it shows up here." : "One moment."}</span>
          </span>
          <Button size="sm" variant="filled" tint="#1ed760" onClick={() => void invoke("open_spotify").catch(() => {})}>
            Open
          </Button>
        </section>
      )}

      {error && <p className="widget-panel-note sp-error" role="alert">{error}</p>}
      <SizeGrip />
    </WidgetPanel>
  );
}

/* ------------------------------------------------------------------ cover */

/** The cover. Keyed by the song, so a new one drops in. */
function Cover({ song, songKey }: { song: NowPlaying; songKey: string }) {
  return (
    <span className="sp-cover-wrap" key={songKey}>
      <span className="sp-cover">
        {song.art ? <img src={song.art} alt="" draggable={false} /> : <SpotifyLogo size={30} />}
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ size */

const WIDTH_KEY = "arcbar.spotify.width";
const MIN_W = 300;
const MAX_W = 500;
const clampW = (w: number) => Math.round(Math.min(MAX_W, Math.max(MIN_W, w)));

/**
 * Drag sideways to resize the panel; the width is kept for next time. The
 * window stays centred on where it was opened from, so each edge moves half
 * as far as the width changes: the width follows the pointer twice over and
 * the grip stays under it. Screen coordinates, since the window moves
 * under the pointer as it resizes.
 */
function SizeGrip() {
  const [width, setWidth] = useState(() => clampW(Number(localStorage.getItem(WIDTH_KEY)) || 356));
  const [drag, setDrag] = useState<{ x: number; w: number; id: number } | null>(null);
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--sp-w", `${width}px`);
  }, [width]);
  return (
    <span
      className={`sp-grip${drag ? " is-dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the panel"
      aria-valuemin={MIN_W}
      aria-valuemax={MAX_W}
      aria-valuenow={width}
      title="Drag to resize"
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ x: e.screenX, w: width, id: e.pointerId });
      }}
      onPointerMove={(e) => {
        if (drag?.id !== e.pointerId) return;
        setWidth(clampW(drag.w + (e.screenX - drag.x) * 2));
      }}
      onPointerUp={(e) => {
        if (drag?.id !== e.pointerId) return;
        setDrag(null);
        localStorage.setItem(WIDTH_KEY, String(width));
      }}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" ? 20 : e.key === "ArrowLeft" ? -20 : 0;
        if (!step) return;
        e.preventDefault();
        const next = clampW(width + step);
        setWidth(next);
        localStorage.setItem(WIDTH_KEY, String(next));
      }}
    >
      <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden>
        <path d="M10 4.5 4.5 10M10 8 8 10" />
      </svg>
    </span>
  );
}

/* ------------------------------------------------------------------ marquee */

/** One line of text that, when it doesn't fit, glides along to show the rest
 *  and back again. */
function Marquee({ text, className }: { text: string; className: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setShift(Math.max(0, (el.firstElementChild as HTMLElement).scrollWidth - el.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return (
    <span ref={box} className={`sp-marquee ${className}${shift ? " is-long" : ""}`} title={text}>
      <span style={{ "--shift": `${-shift}px`, "--glide": `${Math.max(4, shift / 22)}s` } as CSSProperties}>{text}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ timeline */

const time = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Where the song is. Spotify is asked every 1.5 s; in between the position
 * runs on here, so the bar moves smoothly. Drag to jump, if Spotify lets
 * Windows move it.
 */
function Timeline({ song, songKey, onSeek }: { song: NowPlaying; songKey: string; onSeek: (ms: number) => void }) {
  const duration = song.duration_ms ?? 0;
  const [base, setBase] = useState({ at: song.position_ms ?? 0, when: performance.now() });
  const [shown, setShown] = useState(song.position_ms ?? 0);
  const [drag, setDrag] = useState<number | null>(null);
  const seekHold = useRef(0);

  // A fresh reading from Spotify (unless one was just asked for by a seek).
  useEffect(() => {
    if (song.position_ms == null || performance.now() < seekHold.current) return;
    setBase({ at: song.position_ms, when: performance.now() });
  }, [song.position_ms, songKey]);

  useEffect(() => {
    if (!song.playing) return setShown(base.at);
    const id = window.setInterval(() => setShown(Math.min(duration, base.at + performance.now() - base.when)), 250);
    setShown(base.at);
    return () => window.clearInterval(id);
  }, [base, song.playing, duration]);

  if (!duration) return null;
  const value = drag ?? shown;
  const commit = (ms: number) => {
    setDrag(null);
    setBase({ at: ms, when: performance.now() });
    seekHold.current = performance.now() + 1600; // Spotify reports the jump a beat later
    onSeek(ms);
  };
  return (
    <div className="sp-timeline">
      <span className="sp-time">{time(value)}</span>
      <Slider
        className="sp-scrub"
        aria-label="Song position"
        aria-valuetext={`${time(value)} of ${time(duration)}`}
        min={0}
        max={duration}
        step={1000}
        value={Math.min(value, duration)}
        disabled={!song.can_seek}
        onValueChange={setDrag}
        onPointerUp={(e) => commit(Number(e.currentTarget.value))}
        onKeyUp={(e) => commit(Number(e.currentTarget.value))}
      />
      <span className="sp-time">-{time(duration - value)}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ volume */

/** Spotify's own volume (Windows' volume mixer), while it's making sound: a
 *  speaker that opens into a slider when you point at it. */
function SpotifyVolume({ active }: { active: boolean }) {
  const [app, setApp] = useState<AppVolume | null>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const last = useRef(0);

  useEffect(() => {
    if (!active) return;
    const load = () =>
      invoke<AppVolume[]>("sound_mixer")
        .then((apps) => setApp(apps.find((a) => /spotify(\.exe)?$/i.test(a.key)) ?? null))
        .catch(() => {});
    load();
    const id = window.setInterval(load, 2000);
    return () => window.clearInterval(id);
  }, [active]);

  if (!app) return null;
  const level = Math.round((draft ?? (app.muted ? 0 : app.volume)) * 100);
  const Icon = app.muted || level === 0 ? I.VolumeMute : level < 50 ? I.VolumeLow : I.Volume;
  const set = (v: number, force = false) => {
    setDraft(v / 100);
    const t = performance.now();
    if (force || t - last.current > 60) {
      last.current = t;
      void invoke("set_app_volume", { key: app.key, level: v / 100 }).catch(() => {});
    }
  };
  return (
    <div className="sp-volume">
      <Button
        size="sm"
        className="sp-vol-btn"
        title={app.muted ? "Unmute Spotify" : "Mute Spotify"}
        aria-label={app.muted ? "Unmute Spotify" : "Mute Spotify"}
        icon={<Icon size={16} />}
        onClick={() => {
          setApp({ ...app, muted: !app.muted });
          void invoke("set_app_mute", { key: app.key, muted: !app.muted }).catch(() => {});
        }}
      />
      <Slider
        className="sp-vol"
        aria-label="Spotify volume"
        min={0}
        max={100}
        value={level}
        onValueChange={(v) => set(v)}
        onPointerUp={(e) => {
          set(Number(e.currentTarget.value), true);
          setApp({ ...app, volume: Number(e.currentTarget.value) / 100, muted: false });
          setDraft(null);
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ equalizer */

/** Three bars that dance while music plays and rest when it doesn't. */
function Equalizer({ playing }: { playing: boolean }) {
  return (
    <span className={`sp-eq${playing ? " is-playing" : ""}`} aria-hidden>
      <i />
      <i />
      <i />
    </span>
  );
}

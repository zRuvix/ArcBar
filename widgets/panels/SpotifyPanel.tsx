import { useEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, Slider } from "glisse";
import { I } from "../../tauri-src/shared/icons";
import { useEvent } from "../../tauri-src/shared/hooks";
import { closeWidgetPanel, WidgetPanel } from "../../tauri-src/panels/widgets/WidgetPanel";
import { SpotifyLogo, useSpotifyPlayback, type NowPlaying, type SpotifyAction } from "../builtin/Spotify";
import "../widgets.css";
import "./SpotifyPanel.css";

/** One app in the volume mixer (sound.rs `AppVolume`). */
type AppVolume = { key: string; name: string; icon: string | null; volume: number; muted: boolean };

/**
 * The Spotify panel (click the Spotify widget): a record player.
 *
 * The cover sits on the panel with its record half out of the sleeve beside
 * it, turning while the song plays; the song's colours glow through the
 * glass behind. Under it: the title, a timeline you can drag (when Spotify
 * lets Windows move it), shuffle / previous / play / next / repeat (the ones
 * Spotify allows), and Spotify's own volume.
 *
 * Opening, the record slides out of the sleeve and spins up; a new song
 * drops its cover in with a squash and the record swaps; pausing settles the
 * cover back a little and lets the record stop.
 */
export default function SpotifyPanel() {
  const [focused, setFocused] = useState(false);
  const [opened, setOpened] = useState(0);
  useEvent("tauri://focus", () => setFocused(true));
  useEvent("tauri://blur", () => setFocused(false));
  const { now, busy, control, error } = useSpotifyPlayback(focused);
  const send = (action: SpotifyAction) => void control(action);
  const song = now?.active ? now : null;
  const songKey = song ? `${song.title}\u0000${song.artist}` : "";

  return (
    <WidgetPanel panel="spotify" title="Spotify" bare className="sp" onOpen={() => setOpened((n) => n + 1)}>
      {/* The song's colours, glowing through the glass. Keyed by the song so
          a new one fades in over the old. */}
      {song?.art && <div key={songKey} className="sp-glow" style={{ "--art": `url("${song.art}")` } as CSSProperties} />}

      <header className="sp-head">
        <span className="sp-brand">
          <SpotifyLogo size={18} />
          Spotify
          <Equalizer playing={!!song?.playing} />
        </span>
        <Button
          size="sm"
          className="sp-head-btn"
          title="Open Spotify"
          aria-label="Open Spotify"
          icon={<I.Open size={15} />}
          onClick={() => void invoke("open_spotify").catch(() => {})}
        />
        <Button
          size="sm"
          className="sp-head-btn"
          aria-label="Close panel"
          icon={<I.Close size={15} />}
          onClick={() => closeWidgetPanel("spotify")}
        />
      </header>

      {song ? (
        <div className="sp-body" key={`open-${opened}`}>
          <Record song={song} songKey={songKey} />

          <div className="sp-meta" key={songKey}>
            <h2 className="sp-title" title={song.title}>{song.title || "Spotify"}</h2>
            <p className="sp-sub">
              {song.artist}
              {song.album && song.album !== song.title && <span className="sp-album"> · {song.album}</span>}
            </p>
          </div>

          <Timeline song={song} songKey={songKey} onSeek={(ms) => send(`seek:${Math.round(ms)}`)} />

          <div className="sp-transport">
            <Button
              size="md"
              className={`sp-mode${song.shuffle ? " is-on" : ""}`}
              title={song.shuffle == null ? "Spotify doesn't allow shuffle from here" : song.shuffle ? "Shuffle is on" : "Shuffle"}
              aria-label="Shuffle"
              aria-pressed={!!song.shuffle}
              disabled={busy || song.shuffle == null}
              icon={<I.Shuffle size={17} />}
              onClick={() => send(`shuffle:${song.shuffle ? "off" : "on"}`)}
            />
            <Button
              size="lg"
              className="sp-skip"
              title="Previous"
              aria-label="Previous track"
              disabled={busy || !song.can_prev}
              icon={<I.Prev size={20} />}
              onClick={() => send("prev")}
            />
            <Button
              size="lg"
              variant="filled"
              tint="#1ed760"
              className={`sp-play${song.playing ? " is-playing" : ""}`}
              title={song.playing ? "Pause" : "Play"}
              aria-label={song.playing ? "Pause" : "Play"}
              disabled={busy}
              icon={
                <span className="sp-play-icon" key={song.playing ? "pause" : "play"}>
                  {song.playing ? <I.Pause size={22} /> : <I.Play size={22} />}
                </span>
              }
              onClick={() => send("toggle")}
            />
            <Button
              size="lg"
              className="sp-skip"
              title="Next"
              aria-label="Next track"
              disabled={busy || !song.can_next}
              icon={<I.Next size={20} />}
              onClick={() => send("next")}
            />
            <Button
              size="md"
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
              icon={song.repeat === "track" ? <I.RepeatOne size={17} /> : <I.Repeat size={17} />}
              // Off → all → this song → off, as in Spotify.
              onClick={() => send(`repeat:${song.repeat === "off" ? "list" : song.repeat === "list" ? "track" : "off"}`)}
            />
          </div>

          <SpotifyVolume active={focused} />
        </div>
      ) : (
        <div className="sp-empty">
          <span className="sp-empty-logo">
            <SpotifyLogo size={52} />
          </span>
          <h2>{now ? "Nothing playing" : "Looking for Spotify…"}</h2>
          <p>{now ? "Play something in Spotify and it shows up here." : "One moment."}</p>
          <Button variant="filled" tint="#1ed760" onClick={() => void invoke("open_spotify").catch(() => {})}>
            Open Spotify
          </Button>
        </div>
      )}

      {error && <p className="widget-panel-note sp-error" role="alert">{error}</p>}
    </WidgetPanel>
  );
}

/* ------------------------------------------------------------------ record */

/** The cover, with its record half out of the sleeve, turning while it plays. */
function Record({ song, songKey }: { song: NowPlaying; songKey: string }) {
  const art = song.art ? `url("${song.art}")` : undefined;
  return (
    <div className={`sp-record${song.playing ? " is-playing" : ""}`}>
      {/* Keyed by the song: a new one slides its record out again. */}
      <div key={`disc-${songKey}`} className="sp-disc" style={{ "--art": art } as CSSProperties}>
        <span className="sp-disc-label" />
      </div>
      <div key={`cover-${songKey}`} className="sp-cover">
        {song.art ? <img src={song.art} alt="" draggable={false} /> : <SpotifyLogo size={56} />}
      </div>
    </div>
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

  if (!duration) return <div className="sp-timeline is-unknown" aria-hidden />;
  const value = drag ?? shown;
  const commit = (ms: number) => {
    setDrag(null);
    setBase({ at: ms, when: performance.now() });
    seekHold.current = performance.now() + 1600; // Spotify reports the jump a beat later
    onSeek(ms);
  };
  return (
    <div className="sp-timeline">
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
      <div className="sp-times">
        <span>{time(value)}</span>
        <span>-{time(duration - value)}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ volume */

/** Spotify's own volume (Windows' volume mixer), while it's making sound. */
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
      <span className="sp-vol-value">{level}</span>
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

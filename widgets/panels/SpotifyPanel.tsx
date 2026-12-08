import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "glisse";
import { WidgetPanel } from "../../tauri-src/panels/widgets/WidgetPanel";
import "../widgets.css";
import { useEvent } from "../../tauri-src/shared/hooks";
import { SpotifyControls, SpotifyLogo, useSpotifyPlayback } from "../builtin/Spotify";

export default function SpotifyPanel() {
  const [focused, setFocused] = useState(false);
  useEvent("tauri://focus", () => setFocused(true));
  useEvent("tauri://blur", () => setFocused(false));
  const { now, busy, control, error } = useSpotifyPlayback(focused);

  return (
    <WidgetPanel
      panel="spotify"
      title="Spotify"
      actions={<Button size="sm" variant="filled" tint="#1db954" className="widget-panel-button" onClick={() => { void invoke("open_spotify").catch(() => {}); }}>
        Open Spotify
      </Button>}
    >
      {now?.active ? (
        <div className="spotify-expanded">
          {now.art
            ? <img className="spotify-expanded-art" src={now.art} alt="" draggable={false} />
            : <div className="spotify-expanded-art spotify-art--empty"><SpotifyLogo size={38} /></div>}
          <div className="spotify-expanded-track">
            <h2>{now.title || "Spotify"}</h2>
            {now.artist && <p>{now.artist}</p>}
            <SpotifyControls now={now} busy={busy} onControl={(action) => { void control(action); }} />
          </div>
        </div>
      ) : (
        <div className="spotify-expanded">
          <SpotifyLogo size={44} />
          <p className="widget-panel-note">{now ? "Play a song in Spotify to see it here." : "Checking Spotify playback…"}</p>
        </div>
      )}
      {error && <p className="widget-panel-note" role="alert">{error}</p>}
    </WidgetPanel>
  );
}

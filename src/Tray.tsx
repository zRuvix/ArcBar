import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { I } from "./lib/icons";
import { useAppearance, useEdge, useEvent } from "./lib/hooks";
import "./App.css";
import "./Menu.css";
import "./Tray.css";

type TrayApp = { path: string; name: string; icon: string | null };

/**
 * The app tray: background apps that live in the notification area.
 * Left-click opens an app; right-click shows Open / Quit for it.
 */
export default function Tray() {
  const [look] = useAppearance();
  const [apps, setApps] = useState<TrayApp[] | null>(null);
  const [focus, setFocus] = useState<TrayApp | null>(null); // right-clicked app
  const [quitError, setQuitError] = useState("");
  const [quitting, setQuitting] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const showNext = useRef(false); // show the window after the next measure
  const [opens, setOpens] = useState(0); // each open re-measures, which shows the window
  const { edge } = useEdge();
  // Opening animation: icons stay hidden ("armed") until the window is really
  // on screen, then `play` restarts the staggered rise so none of it is missed.
  const [armed, setArmed] = useState(false);
  const [play, setPlay] = useState(0);

  const load = () =>
    invoke<TrayApp[]>("get_tray_apps")
      .then(setApps)
      .catch(() => setApps([]));

  useEffect(() => {
    load();
  }, []);

  useEvent("tray-opened", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    setFocus(null);
    setQuitError("");
    setArmed(true);
    showNext.current = true;
    setOpens((n) => n + 1);
    load();
  });

  // Size the window to the content, then show it (first measure after opening).
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || apps === null) return;
    const fit = () => {
      const show = showNext.current;
      showNext.current = false;
      const r = el.getBoundingClientRect();
      const done = invoke("fit_tray", { width: Math.ceil(r.width), height: Math.ceil(r.height), show });
      if (show)
        done.finally(() => {
          setArmed(false);
          setPlay((n) => n + 1);
        });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [apps, focus, opens]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (focus) setFocus(null);
      else invoke("toggle_tray");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus]);

  const open = (app: TrayApp) => invoke("tray_open", { path: app.path });
  const quit = async (app: TrayApp) => {
    setQuitting(true);
    setQuitError("");
    try {
      await invoke("tray_quit", { path: app.path });
      setFocus(null);
    } catch (error) {
      setQuitError(String(error));
    } finally {
      setQuitting(false);
      window.setTimeout(load, 600);
    }
  };

  return (
    <div
      ref={root}
      className={`menu tray tray--from-${edge}${armed ? " is-armed" : ""}`}
      style={{ "--accent": look.accent } as React.CSSProperties}
    >
      {focus ? (
        <div className="tray-actions" role="menu" key="actions">
          <button className="tray-head" onClick={() => setFocus(null)} title="Back">
            <I.Back size={16} className="m-icon" />
            <AppIcon app={focus} size={18} />
            <span className="tray-name">{focus.name}</span>
          </button>
          <div className="m-sep" role="separator" />
          <button className="m-item" role="menuitem" onClick={() => open(focus)}>
            <I.Open size={18} className="m-icon" />
            Open
          </button>
          <button className="m-item m-item--danger" role="menuitem" disabled={quitting} onClick={() => quit(focus)}>
            <I.Power size={18} className="m-icon" />
            Quit
          </button>
          {quitError && <div className="action-error tray-error" role="alert">{quitError}</div>}
        </div>
      ) : apps && apps.length === 0 ? (
        <div className="tray-empty">No background apps</div>
      ) : (
        <div
          key={`grid-${play}`}
          className="tray-grid"
          style={{ gridTemplateColumns: `repeat(${Math.min(Math.max(apps?.length ?? 1, 1), 5)}, 36px)` }}
        >
          {(apps ?? []).map((app, i) => (
            <button
              key={app.path}
              className="tray-app"
              style={{ "--i": i } as React.CSSProperties}
              title={app.name}
              onClick={() => open(app)}
              onContextMenu={(e) => {
                e.preventDefault();
                setQuitError("");
                setFocus(app);
              }}
            >
              <AppIcon app={app} size={20} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function AppIcon({ app, size }: { app: TrayApp; size: number }) {
  return app.icon ? (
    <img src={app.icon} alt="" width={size} height={size} draggable={false} />
  ) : (
    <span className="tray-letter" style={{ width: size, height: size }}>
      {app.name.charAt(0).toUpperCase()}
    </span>
  );
}

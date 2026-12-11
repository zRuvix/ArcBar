import { useEffect, useState } from "react";
import {
  attention,
  closeTask,
  desktopClick,
  dismissQuit,
  greet,
  mountRest,
  notify,
  openApp,
  restoreSettings,
  snapshot,
  subscribe,
  viewportSize,
} from "./backend";
import "./Desktop.css";

const LABELS = ["bar", "settings", "menu", "today", "quick", "spotify", "ai-limits", "cleaner", "toasts", "tip"];

function useSim() {
  const [snap, setSnap] = useState(snapshot);
  useEffect(() => subscribe(() => setSnap(snapshot())), []);
  return snap;
}

export default function Desktop() {
  const snap = useSim();
  const bar = snap.windows.bar;
  useEffect(() => {
    const apply = () => viewportSize(window.innerWidth, window.innerHeight);
    apply();
    window.addEventListener("resize", apply);
    const warm = window.setTimeout(mountRest, 1400);
    const hello = window.setTimeout(greet, 4600);
    return () => {
      window.removeEventListener("resize", apply);
      window.clearTimeout(warm);
      window.clearTimeout(hello);
    };
  }, []);

  const iconTop = snap.edge === "top" ? bar.y + bar.h + 18 : 22;
  const chipEdge = snap.edge === "bottom" ? { top: 22, left: 128 } : { bottom: 22, left: 22 };

  return (
    <div
      className="sim"
      style={{ backgroundImage: snap.wallpaper ? `url(${snap.wallpaper})` : undefined }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) desktopClick();
      }}
    >
      <div className="sim-icons" style={{ top: iconTop }} data-desktop="">
        {snap.apps.map((app) => (
          <button key={app.path} className="sim-icon" onClick={() => openApp(app.path)}>
            <img src={app.icon} alt="" draggable={false} />
            <span>{app.name}</span>
          </button>
        ))}
      </div>

      {!snap.hideTaskbar && (
        <div className={`sim-taskbar sim-taskbar--${snap.edge}`} data-desktop="">
          <span className="sim-taskbar-start" aria-hidden><i /></span>
          <span>Windows taskbar</span>
          <time>{new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
        </div>
      )}

      {snap.startOpen && (
        <div
          className="sim-start"
          style={{ left: bar.x + 10, top: snap.edge === "top" ? bar.y + bar.h + 10 : undefined, bottom: snap.edge === "bottom" ? window.innerHeight - bar.y + 10 : undefined }}
        >
          <p>Start</p>
          {snap.apps.map((app) => (
            <button key={app.path} onClick={() => openApp(app.path)}>
              <img src={app.icon} alt="" />
              {app.name}
            </button>
          ))}
        </div>
      )}

      {snap.notice && <div className="sim-notice" style={snap.edge === "top" ? { top: bar.y + bar.h + 16 } : { bottom: window.innerHeight - bar.y + 16 }}>{snap.notice}</div>}

      {snap.settingsMinimized && (
        <button className="sim-minimized" style={chipEdge} onClick={restoreSettings}>Arcbar Settings</button>
      )}

      {snap.taskOpen && (
        <section className="sim-os" role="dialog" aria-label="Task Manager">
          <header>
            <strong>Task Manager</strong>
            <button onClick={closeTask} aria-label="Close">×</button>
          </header>
          <p>Sample processes. CPU is moving so the dock widget has something to show.</p>
          <ul>
            <li><span>Arcbar</span><b>{snap.cpu}%</b></li>
            {snap.apps.slice(0, 4).map((app) => (
              <li key={app.path}><span>{app.name}</span><b>—</b></li>
            ))}
          </ul>
        </section>
      )}

      {snap.quitOpen && (
        <div className="sim-quit" role="dialog" aria-label="Quit Arcbar">
          <strong>Quit would close Arcbar</strong>
          <p>On the desktop that restores the Windows taskbar and notification banners. This preview stays open.</p>
          <button onClick={dismissQuit}>Keep testing</button>
        </div>
      )}

      <div className="sim-chip" style={chipEdge}>
        <span>Simulation</span>
        <button onClick={notify}>Notify</button>
        <button onClick={attention}>Ping</button>
      </div>

      {LABELS.map((label) => {
        if (!snap.mount.includes(label)) return null;
        const win = snap.windows[label];
        if (!win) return null;
        const zoom = win.zoom || 1;
        return (
          <iframe
            key={label}
            title={`Arcbar ${label}`}
            src={`/?sim=1&view=${label}`}
            style={{
              left: win.x,
              top: win.y,
              width: win.w / zoom,
              height: win.h / zoom,
              zoom,
              visibility: win.visible ? "visible" : "hidden",
              pointerEvents: win.visible && win.pointer ? "auto" : "none",
              zIndex: win.z,
            }}
          />
        );
      })}
    </div>
  );
}

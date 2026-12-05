import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowDownSquare, ArrowUpSquare } from "reicon-react";
import { Duo } from "./lib/Duo";
import {
  useAppearance,
  useClock,
  useEdge,
  useEvent,
  useIconColors,
  useIcons,
  usePoll,
  type Battery,
  type RunningApp,
} from "./lib/hooks";

/* ------------------------------------------------------------------ taskbar */

/** Start button: click opens Start, click again closes it (handled in Rust). */
export function StartWidget() {
  return (
    <button className="tile start" title="Start" onClick={() => invoke("open_start")}>
      <WindowsLogo />
    </button>
  );
}

/** The Windows mark as four soft silver panes. */
function WindowsLogo() {
  const pane = (x: number, y: number) => (
    <rect x={x} y={y} width="9.2" height="9.2" rx="1.6" fill="url(#arcbar-win)" />
  );
  return (
    <svg className="win-logo" viewBox="0 0 24 24" width="26" height="26" aria-hidden>
      <defs>
        <linearGradient id="arcbar-win" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#c4c9d2" />
        </linearGradient>
      </defs>
      {pane(2.2, 2.2)}
      {pane(12.6, 2.2)}
      {pane(2.2, 12.6)}
      {pane(12.6, 12.6)}
    </svg>
  );
}

/**
 * Pinned apps (your order) then running apps (the order they opened) — focusing
 * an app never moves it. Drag an app to a new spot to pin it there.
 * Hovering an app with open windows shows live previews of them (preview.rs).
 * Windows' own events (shellhook.rs) refresh the list the moment a window
 * opens, closes or takes focus; the poll is only a safety net. An app that
 * notifies (a toast, an unread badge) or flashes for attention blinks twice
 * and keeps a red dot until you open it.
 */
export function AppsWidget() {
  const [tick, setTick] = useState(0);
  const items = usePoll<RunningApp[]>("taskbar_items", 800, tick);
  const icons = useIcons(items);
  const colors = useIconColors(icons);
  const [drag, setDrag] = useState<number | null>(null);
  const [order, setOrder] = useState<RunningApp[] | null>(null);
  useEvent("pinned-changed", () => setTick((t) => t + 1));

  // Instant refresh on window events. Windows reports a new window before it
  // has its title or is visible, so look again a moment later too.
  const refresh = useRef<number[]>([]);
  useEvent("windows-changed", () => {
    refresh.current.forEach((id) => window.clearTimeout(id));
    refresh.current = [0, 180].map((ms) => window.setTimeout(() => setTick((t) => t + 1), ms));
  });

  // Attention: app key -> when it asked (keys the blink so it plays once).
  const [attention, setAttention] = useState<Record<string, number>>({});
  const latest = useRef(items);
  latest.current = items;
  const flag = (app: RunningApp | undefined) => {
    if (!app || app.active) return;
    setAttention((m) => (m[app.key] ? m : { ...m, [app.key]: Date.now() }));
  };
  // The app flashed its window (shellhook.rs)…
  useEvent<number>("app-attention", (hwnd) => flag(latest.current?.find((a) => a.windows.includes(hwnd))));
  // …or showed a notification / set an unread badge (notifications.rs).
  useEvent<{ aumid: string; path: string | null }>("app-notified", ({ aumid, path }) => {
    const id = aumid.toLowerCase();
    const p = path?.toLowerCase();
    flag(
      latest.current?.find(
        (a) => a.windows.length > 0 && (a.aumid?.toLowerCase() === id || (p !== undefined && a.path.toLowerCase() === p)),
      ),
    );
  });
  // Opening the app (or closing it) clears its badge.
  useEffect(() => {
    if (!items) return;
    setAttention((m) => {
      const keep = Object.fromEntries(
        Object.entries(m).filter(([k]) => items.some((a) => a.key === k && !a.active && a.windows.length > 0)),
      );
      return Object.keys(keep).length === Object.keys(m).length ? m : keep;
    });
  }, [items]);

  // Window previews: rest on an app for a moment to open them; once open,
  // moving to another app switches straight away, like the Windows taskbar.
  const hoverTimer = useRef<number | null>(null);
  const previewOpen = useRef(false);
  useEvent("preview-closed", () => (previewOpen.current = false));
  const cancelHover = () => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };
  const showPreview = (app: RunningApp) => {
    previewOpen.current = true;
    invoke("preview_open", { windows: app.windows, path: app.path });
  };
  const hoverIn = (app: RunningApp) => {
    cancelHover();
    if (drag !== null) return;
    if (app.windows.length === 0) {
      if (previewOpen.current) invoke("preview_leave");
      return;
    }
    if (previewOpen.current) showPreview(app);
    else hoverTimer.current = window.setTimeout(() => showPreview(app), 400);
  };
  const hoverOut = () => {
    cancelHover();
    if (previewOpen.current) invoke("preview_leave");
  };
  const closePreview = () => {
    cancelHover();
    if (previewOpen.current) invoke("preview_hide");
    previewOpen.current = false;
  };

  const list = order ?? items ?? [];

  const click = (app: RunningApp) => {
    closePreview();
    return app.windows.length
      ? invoke("activate_app", { hwnd: app.windows[0] })
      : invoke("launch_app", { path: app.path });
  };

  const finishDrag = () => {
    if (order && drag !== null) {
      const moved = order[drag];
      // Everything already pinned, plus the app you just placed, in the new order.
      const pinned = order.filter((a) => a.pinnable && (a.pinned || a.key === moved.key)).map((a) => a.path);
      invoke("set_pinned", { pinned }).then(() => setTick((t) => t + 1));
    }
    setOrder(null);
    setDrag(null);
  };

  return (
    <div className="apps">
      {list.map((app, i) => {
        const icon = icons[app.path];
        const cls = [
          "tile app",
          app.active && "is-active",
          app.windows.length > 1 && "is-multi",
          app.windows.length === 0 && "is-closed",
          attention[app.key] && "has-attention",
          drag === i && "is-dragging",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            key={app.key}
            className={cls}
            style={{ "--app": colors[app.path] ?? "rgba(255, 255, 255, 0.9)" } as React.CSSProperties}
            title={app.pinned ? `${app.name} (pinned)` : app.name}
            onClick={() => click(app)}
            onPointerEnter={() => hoverIn(app)}
            onPointerLeave={hoverOut}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              closePreview();
              invoke("app_menu", {
                path: app.path,
                windows: app.windows,
                pinned: app.pinned,
                pinnable: app.pinnable,
              });
            }}
            draggable={app.pinnable}
            onDragStart={(e) => {
              closePreview();
              e.dataTransfer.effectAllowed = "move";
              setDrag(i);
              setOrder(list);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (drag === null || drag === i || !app.pinnable) return;
              const next = [...list];
              const [moved] = next.splice(drag, 1);
              next.splice(i, 0, moved);
              setOrder(next);
              setDrag(i);
            }}
            onDragEnd={finishDrag}
          >
            {icon ? (
              <img key={attention[app.key] ?? 0} src={icon} alt="" draggable={false} />
            ) : icon === null ? (
              <span className="letter">{app.name.charAt(0).toUpperCase()}</span>
            ) : (
              <span className="icon-loading" aria-hidden />
            )}
            <span className="dot" aria-hidden />
            {attention[app.key] && <span className="badge-attn" aria-label="Wants attention" />}
          </button>
        );
      })}
    </div>
  );
}

/** Opens the app tray: background apps that live in the notification area.
 *  The arrow points the way the tray opens (away from the screen edge). */
export function TrayButton() {
  const { edge } = useEdge();
  return (
    <button className="tile tile--small tray-button" onClick={() => invoke("toggle_tray")} title="Background apps">
      <Duo icon={edge === "top" ? ArrowDownSquare : ArrowUpSquare} size={22} />
    </button>
  );
}

/* ------------------------------------------------------------------ clock */

/** Short weekday (SUN, MON…) over the date, then the time. Click: the Today
 *  panel (calendar + notifications), or Windows' notification centre if
 *  that's chosen in Settings. */
export function ClockWidget() {
  const now = useClock();
  const [look] = useAppearance();
  return (
    <button
      className="cell clock is-button"
      title={now.toLocaleDateString([], { dateStyle: "full" })}
      onClick={() => (look.own_panel ? invoke("toggle_today") : invoke("system_panel", { kind: "notifications" }))}
    >
      <div className="clock-date">
        <span className="eyebrow">{now.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase()}</span>
        <span className="clock-md">{now.toLocaleDateString([], { month: "short", day: "numeric" })}</span>
      </div>
      <span className="clock-time">{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
    </button>
  );
}

/* ------------------------------------------------------------------ battery */

/** Battery outline filled to the level, bolt while charging, then the
 *  percentage. Click: the Quick panel (Wi-Fi, volume, brightness…), or
 *  Windows' Quick Settings if that's chosen in Settings.
 *  Hidden on desktops without a battery. */
export function BatteryWidget() {
  const b = usePoll<Battery>("get_battery", 15_000);
  const [look] = useAppearance();
  if (!b || b.percent === null) return null;
  const pct = Math.min(100, Math.max(0, b.percent));
  const tone = b.charging ? "charging" : pct <= 15 ? "hot" : pct <= 30 ? "warm" : "ok";
  return (
    <button
      className={`cell battery battery--${tone} is-button`}
      title={b.charging ? `${pct}% · charging` : `${pct}% remaining`}
      onClick={() => (look.own_quick ? invoke("toggle_quick") : invoke("system_panel", { kind: "quick" }))}
    >
      <span className="battery-icon" aria-hidden>
        <span className="battery-fill" style={{ width: `${pct}%` }} />
        {b.charging && (
          <svg className="battery-bolt" viewBox="0 0 10 14" width="9" height="12">
            <path d="M6 0 0 8h4l-1 6 7-9H6l1-5z" fill="currentColor" />
          </svg>
        )}
      </span>
      <span className="battery-pct">{pct}%</span>
    </button>
  );
}

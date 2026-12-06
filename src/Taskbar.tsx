import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { batteryTone } from "./components/BatteryIcon";
import { disintegrate } from "./lib/disintegrate";
import {
  isCharged,
  powerState,
  useAppearance,
  useClock,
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
  // Reordering is a pointer-driven drag (not the browser's drag-and-drop, which
  // drags a ghost image and swaps tiles erratically): the real tile follows
  // the pointer along the row, neighbours glide aside to open the gap where it
  // will land, and on release it settles into the gap. Pinned or not, any
  // tile can go anywhere; dragging never changes whether it's pinned.
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const justDragged = useRef(false);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [pinError, setPinError] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  // Tile elements by app key, and where each was on screen just before a drop.
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const flipFrom = useRef<Map<string, number> | null>(null);
  useEvent("pinned-changed", () => setTick((t) => t + 1));
  useEvent<string>("pin-error", setPinError);
  useEffect(() => {
    const viewport = scroll.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY || dragRef.current?.active) return;
      if (viewport.scrollWidth <= viewport.clientWidth) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientWidth : 1;
      viewport.scrollLeft += event.deltaY * unit;
      event.preventDefault();
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, []);

  // Instant refresh on window events. Windows reports a new window before it
  // has its title or is visible, so look again a moment later too.
  const refresh = useRef<number[]>([]);
  useEvent("windows-changed", () => {
    refresh.current.forEach((id) => window.clearTimeout(id));
    refresh.current = [0, 180].map((ms) => window.setTimeout(() => setTick((t) => t + 1), ms));
  });

  // End task: the tile breaks into pixels and drifts away. An app that isn't
  // pinned then leaves the row (its neighbours glide in); a pinned one stays
  // on the bar, so its icon comes back once the dust has gone.
  const [vanishing, setVanishing] = useState<Record<string, true>>({});
  const vanishFrom = useRef<{ key: string; lefts: Map<string, number> } | null>(null);
  const unvanish = (key: string) =>
    setVanishing((v) => {
      if (!v[key]) return v;
      const { [key]: _, ...rest } = v;
      return rest;
    });
  useEvent<string>("app-ended", (path) => {
    const app = latest.current?.find((a) => a.path.toLowerCase() === path.toLowerCase());
    const el = app && tiles.current.get(app.key);
    if (!app || !el) return;
    closePreview();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dust = reduce ? Promise.resolve() : disintegrate(el.querySelector("img"));
    setVanishing((v) => ({ ...v, [app.key]: true }));
    dust.then(() => {
      if (app.pinned) return unvanish(app.key);
      // Where everything sits now, so the row can close the gap smoothly.
      vanishFrom.current = {
        key: app.key,
        lefts: new Map([...tiles.current].map(([k, t]) => [k, t.getBoundingClientRect().left])),
      };
      // If the app somehow survived, bring its tile back.
      window.setTimeout(() => unvanish(app.key), 2500);
    });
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
    if (dragRef.current?.active) return;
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

  const current = items ?? [];
  const list = placement ? placeTile(current, placement) : current;
  const position = drag?.active ? dragPosition(list, drag) : null;

  const click = (app: RunningApp) => {
    if (justDragged.current) {
      justDragged.current = false; // the release of a drag, not a click
      return;
    }
    closePreview();
    return app.windows.length
      ? invoke("activate_app", { hwnd: app.windows[0] })
      : invoke("launch_app", { path: app.path });
  };

  // Keep the placement visible while polling catches up. Use fresh tile data
  // throughout so a pending save cannot resurrect a window or hide a new one.
  useEffect(() => {
    if (!placement || !items) return;
    if (sameOrder(items, placement)) setPlacement(null);
  }, [items, placement]);
  useEffect(() => {
    if (!placement) return;
    const id = window.setTimeout(() => setPlacement(null), 3000);
    return () => window.clearTimeout(id);
  }, [placement]);
  useEffect(() => {
    if (!pinError) return;
    const id = window.setTimeout(() => setPinError(""), 6500);
    return () => window.clearTimeout(id);
  }, [pinError]);
  useLayoutEffect(() => {
    const active = dragRef.current;
    if (active && !items?.some((a) => a.key === active.key)) {
      dragRef.current = null;
      setDrag(null);
    }
  }, [items]);

  // FLIP: after a drop re-lays the row, move each tile from where it was on
  // screen to its new place with one animation. Neighbours are already where
  // they belong (delta 0, no motion); only the dropped tile glides home.
  const glide = (from: Map<string, number>) => {
    for (const [key, el] of tiles.current) {
      const before = from.get(key);
      if (before === undefined) continue;
      const delta = before - el.getBoundingClientRect().left;
      if (Math.abs(delta) < 0.5) continue;
      el.animate([{ translate: `${delta}px 0` }, { translate: "0px 0" }], {
        duration: 320,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      });
    }
  };
  useLayoutEffect(() => {
    const from = flipFrom.current;
    if (!from) return;
    flipFrom.current = null;
    glide(from);
  });
  // An ended app's tile has left the row: close the gap the same way.
  useLayoutEffect(() => {
    const gone = vanishFrom.current;
    if (!gone || items?.some((a) => a.key === gone.key)) return;
    vanishFrom.current = null;
    unvanish(gone.key);
    glide(gone.lefts);
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps

  const startDrag = (e: React.PointerEvent<HTMLButtonElement>, app: RunningApp) => {
    if (e.button !== 0 || dragRef.current || placement) return;
    const gap = parseFloat(getComputedStyle(e.currentTarget.parentElement!).columnGap) || 0;
    const x = e.clientX + (scroll.current?.scrollLeft ?? 0);
    // Capture now, so a quick flick can't slip off the tile before the drag starts.
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      key: app.key,
      pointerId: e.pointerId,
      startX: x,
      x,
      slot: e.currentTarget.offsetWidth + gap,
      active: false,
    };
  };

  const moveDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    // The release went missing (focus moved to another app mid-press): a
    // hover must never carry on a drag.
    if (!(e.buttons & 1)) return endDrag(e, true);
    const x = e.clientX + (scroll.current?.scrollLeft ?? 0);
    if (!d.active) {
      if (Math.abs(x - d.startX) < 5) return; // small wobble: still a click
      closePreview();
    }
    dragRef.current = { ...d, x, active: true };
    setDrag(dragRef.current);
  };

  const endDrag = (e: React.PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d.active) return;
    justDragged.current = !cancelled;
    window.setTimeout(() => (justDragged.current = false), 0);

    // Where everything is on screen right now (drag offsets included).
    flipFrom.current = new Map([...tiles.current].map(([k, el]) => [k, el.getBoundingClientRect().left]));
    setDrag(null);
    if (cancelled) return;

    const drop = dragPosition(list, { ...d, x: e.clientX + (scroll.current?.scrollLeft ?? 0) });
    if (!drop || !drop.changed) return;
    const moved = list[drop.from];
    const row = list.filter((a) => a.key !== moved.key);
    row.splice(drop.over, 0, moved);
    const next = { keys: row.map((a) => a.key.toLowerCase()) };
    setPlacement(next);
    setPinError("");
    invoke("set_row", { keys: next.keys });
    // A pin also saves its place among the pins, so it survives a restart.
    const nextPin = row.slice(drop.over + 1).find((a) => a.pinned);
    const saved = moved.pinned ? invoke("place_pin", { path: moved.path, before: nextPin?.path ?? null }) : Promise.resolve();
    saved
      .then(() => setTick((t) => t + 1))
      .catch((error) => {
        setPlacement((pending) => pending === next ? null : pending);
        setPinError(String(error));
      });
  };

  /** Where each tile sits during a drag: the dragged one under the pointer,
   *  the ones it passed shifted one slot towards where it came from. */
  const shift = (app: RunningApp, i: number) => {
    if (!drag || !position) return 0;
    const { from, over, dx } = position;
    if (app.key === drag.key) return dx;
    if (from < over && i > from && i <= over) return -drag.slot;
    if (from > over && i >= over && i < from) return drag.slot;
    return 0;
  };

  return (
    <div className="apps-scroll" ref={scroll}>
      {pinError && <div className="app-error" role="alert" title={pinError}>{pinError}</div>}
      <div className="apps">
        {list.map((app, i) => {
          const icon = icons[app.path];
          const cls = [
            "tile app",
            app.active && "is-active",
            app.windows.length > 1 && "is-multi",
            app.windows.length === 0 && "is-closed",
            attention[app.key] && "has-attention",
            vanishing[app.key] && "is-vanishing",
            drag?.active && drag.key === app.key && "is-dragging",
            drag?.active && "is-reordering",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <button
              key={app.key}
              ref={(el) => {
                if (el) tiles.current.set(app.key, el);
                else tiles.current.delete(app.key);
              }}
              className={cls}
              style={
                {
                  "--app": colors[app.path] ?? "rgba(255, 255, 255, 0.9)",
                  translate: `${shift(app, i)}px 0`,
                } as React.CSSProperties
              }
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
              draggable={false}
              onPointerDown={(e) => startDrag(e, app)}
              onPointerMove={moveDrag}
              onPointerUp={(e) => endDrag(e)}
              onPointerCancel={(e) => endDrag(e, true)}
              onLostPointerCapture={(e) => endDrag(e, true)}
            >
              {icon ? (
                <img key={attention[app.key] ?? 0} src={icon} alt="" draggable={false} />
              ) : icon === null ? (
                <span className="letter">{app.name.charAt(0).toUpperCase()}</span>
              ) : (
                <span className="icon-loading" aria-hidden />
              )}
              <span className="dot" aria-hidden />
              {app.mentions ? (
                // The count stays until you read them in the app; it replaces the plain dot.
                <span key={app.mentions} className="badge-count" aria-label={`${app.mentions} unread mentions`}>
                  {app.mentions > 99 ? "99+" : app.mentions}
                </span>
              ) : (
                attention[app.key] && <span className="badge-attn" aria-label="Wants attention" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A drag in progress on the app row (pixel offsets along the row). */
type Drag = { key: string; pointerId: number; startX: number; x: number; slot: number; active: boolean };
/** A drop waiting to show up in polled data: the row's tile keys, lowercase. */
type Placement = { keys: string[] };

function dragPosition(list: RunningApp[], drag: Drag) {
  // Any tile can go anywhere on the row. Dragging reorders; it never pins or
  // unpins an app (that's the right-click menu's job).
  const from = list.findIndex((tile) => tile.key === drag.key);
  if (from < 0) return null;
  const dx = Math.min((list.length - 1 - from) * drag.slot, Math.max(-from * drag.slot, drag.x - drag.startX));
  const over = from + Math.round(dx / drag.slot);
  return { from, over, dx, changed: over !== from };
}

/** The row in the order it was dropped in, until polling catches up. Tiles
 *  that weren't there at the drop go at the end. */
function placeTile(list: RunningApp[], { keys }: Placement) {
  const rank = (tile: RunningApp) => {
    const i = keys.indexOf(tile.key.toLowerCase());
    return i < 0 ? keys.length : i;
  };
  return [...list].sort((a, b) => rank(a) - rank(b));
}

const sameOrder = (list: RunningApp[], { keys }: Placement) =>
  list.length === keys.length && list.every((tile, i) => tile.key.toLowerCase() === keys[i]);

/** Opens the control panel (Quick settings, which also lists the background
 *  apps that used to sit behind the tray arrow). Its icon is two switches,
 *  one on and one off. Saved in the bar layout as "tray". */
export function ControlButton({ demo }: { demo?: boolean }) {
  const [look] = useAppearance();
  return (
    <button
      className="tile tile--small control-button"
      onClick={() => !demo && (look.own_quick ? invoke("toggle_quick") : invoke("system_panel", { kind: "quick" }))}
      title="Control panel"
    >
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden>
        <rect className="cc-track is-on" x="2" y="3.5" width="20" height="7.5" rx="3.75" />
        <circle className="cc-knob" cx="18.25" cy="7.25" r="2.4" />
        <rect className="cc-track" x="2" y="13" width="20" height="7.5" rx="3.75" />
        <circle className="cc-knob is-off" cx="5.75" cy="16.75" r="2.4" />
      </svg>
    </button>
  );
}

/* ------------------------------------------------------------------ clock */

/** Short weekday (SUN, MON…) over the date, then the time. Click: the Today
 *  panel (calendar + notifications), or Windows' notification centre if
 *  that's chosen in Settings. */
export function ClockWidget({ demo }: { demo?: boolean }) {
  return demo ? <ClockFace now={DEMO_TIME} /> : <LiveClock />;
}

/** The Settings preview's clock: a fixed time, no timer running. */
const DEMO_TIME = new Date(2026, 0, 4, 9, 41);

function LiveClock() {
  const now = useClock();
  const [look] = useAppearance();
  return (
    <ClockFace
      now={now}
      onClick={() => (look.own_panel ? invoke("toggle_today") : invoke("system_panel", { kind: "notifications" }))}
    />
  );
}

function ClockFace({ now, onClick }: { now: Date; onClick?: () => void }) {
  return (
    <button className="cell clock is-button" title={now.toLocaleDateString([], { dateStyle: "full" })} onClick={onClick}>
      <div className="clock-date">
        <span className="eyebrow">{now.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase()}</span>
        <span className="clock-md">{now.toLocaleDateString([], { month: "short", day: "numeric" })}</span>
      </div>
      <span className="clock-time">{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
    </button>
  );
}

/* ------------------------------------------------------------------ battery */

/** The battery, which also opens Quick settings. A desktop has no battery,
 *  so there it isn't shown at all: the control button opens the panel. */
/** The Settings preview's battery: a fixed level, nothing polled. */
const DEMO_BATTERY = { percent: 80, charging: false, plugged: false } as Battery;

export function BatteryWidget({ demo }: { demo?: boolean }) {
  const polled = usePoll<Battery>(demo ? null : "get_battery", 5_000);
  const b = demo ? DEMO_BATTERY : polled;
  const [look] = useAppearance();
  const pct = b?.percent ?? null;
  if (!b || pct === null) return <></>;
  const title = look.own_quick ? "Quick settings" : "Windows Quick Settings";
  return (
    <button
      className="cell battery is-button"
      aria-label={title}
      title={`${title} · ${pct}% · ${powerState(b)}`}
      onClick={() => !demo && (look.own_quick ? invoke("toggle_quick") : invoke("system_panel", { kind: "quick" }))}
    >
      <TallBattery pct={pct} charging={b.charging} plugged={b.plugged} full={isCharged(b)} />
    </button>
  );
}

/** One wave crest repeated, twice as wide as the tile so it can slide. */
const WAVE = "M0 6 Q 10 0 20 6 T 40 6 T 60 6 T 80 6 V 12 H 0 Z";

/** The bar's battery: a smooth rounded tile that fills from the bottom like
 *  a gauge, its surface a soft double wave, with the level written across
 *  it: a bolt while charging (the waves roll), a plug when plugged in but not
 *  charging. */
function TallBattery({
  pct,
  charging,
  plugged,
  full,
}: {
  pct: number;
  charging: boolean;
  plugged: boolean;
  full: boolean;
}) {
  const level = Math.min(100, Math.max(0, pct));
  return (
    <span
      className={`battery-tall battery--${batteryTone(level, charging, full)}${charging && !full ? " is-charging" : ""}`}
      aria-hidden
    >
      <span className="battery-tall-fill" style={{ height: `${level}%` }}>
        <svg className="battery-tall-wave battery-tall-wave--back" viewBox="0 0 80 12" preserveAspectRatio="none">
          <path d={WAVE} />
        </svg>
        <svg className="battery-tall-wave" viewBox="0 0 80 12" preserveAspectRatio="none">
          <path d={WAVE} />
        </svg>
      </span>
      <span className="battery-tall-pct">
        {charging ? (
          <svg viewBox="0 0 10 14" width="7" height="10">
            <path d="M6 0 0 8h4l-1 6 7-9H6l1-5z" fill="currentColor" />
          </svg>
        ) : (
          plugged && (
            <svg viewBox="0 0 12 14" width="8" height="10">
              <path d="M3.5 0v3.5M8.5 0v3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M1.5 3.5h9v2.5A4.5 4.5 0 0 1 6 10.5 4.5 4.5 0 0 1 1.5 6z" fill="currentColor" />
              <path d="M6 10.5V14" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          )
        )}
        {level}
      </span>
    </span>
  );
}

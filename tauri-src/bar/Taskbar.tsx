import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { StartIcon } from "./StartIcons";
import { disintegrate } from "./disintegrate";
import {
  useAppearance,
  useEvent,
  useIconColors,
  useIcons,
  usePoll,
  type RunningApp,
} from "../shared/hooks";

/* ------------------------------------------------------------------ taskbar */

/** Fired on window once the app row has its apps and icons (first open). */
export const APPS_READY = "arcbar-apps-ready";
let announced = false;
/** Whether APPS_READY has fired, for a listener that may have come too late. */
export const appsAnnounced = () => announced;

/** Start button: click opens Start, click again closes it (handled in Rust).
 *  Its artwork is picked in Settings › Appearance (StartIcons.tsx). */
export function StartWidget() {
  const [look] = useAppearance();
  return (
    <button className="tile start" title="Start" onClick={() => invoke("open_start")}>
      <StartIcon id={look.start_icon} size={56} />
    </button>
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
  // First open: tell the bar once the apps and their icons are here, so it
  // slides in complete instead of filling in on screen (Bar.tsx).
  const announced = useRef(false);
  useEffect(() => {
    if (announced.current || !items) return;
    const announce = () => {
      if (announced.current) return;
      announced.current = true;
      markAnnounced();
      window.dispatchEvent(new Event(APPS_READY));
    };
    if (items.every((a) => icons[a.path] !== undefined)) return announce();
    // Some icons are slow: don't hold the bar back for long.
    const id = window.setTimeout(announce, 500);
    return () => window.clearTimeout(id);
  }, [items, icons]);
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
                  "--i": i,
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

function markAnnounced() {
  announced = true;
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

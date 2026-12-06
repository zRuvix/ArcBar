import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LiquidGlass } from "./components/LiquidGlass";
import { useAppearance, useEdge, useWidgets, type WidgetPlace, type Zone } from "./lib/hooks";
import { AppsWidget, BatteryWidget, ClockWidget, ControlButton, StartWidget } from "./Taskbar";
import { WIDGET_VIEWS, type WidgetProps } from "./Widgets";
import "./App.css";

/** Everything after the apps, by kind: widgets from Settings and the
 *  built-in tray, battery and clock. */
const ITEM_VIEWS: Record<WidgetPlace["kind"], (props: WidgetProps) => React.JSX.Element> = {
  ...WIDGET_VIEWS,
  tray: ControlButton, // the control panel button (kept as "tray" in saved layouts)
  battery: BatteryWidget,
  clock: ClockWidget,
};

/** Default empty space at each end of the bar (appbar.rs `DEFAULT_SIDE_GAP`). */
const DEFAULT_SIDE_GAP = 0.05;

/**
 * A grip on one end of the bar. Drag it out to make the bar longer, in to
 * make it shorter; the other end follows, so the bar stays centred.
 * Double-click puts the default length back.
 */
function ResizeGrip({ side }: { side: "left" | "right" }) {
  const gap = useRef(DEFAULT_SIDE_GAP);
  const start = useRef<{ id: number; x: number; gap: number } | null>(null);
  const frame = useRef(0);
  const next = useRef(gap.current);
  useEffect(() => {
    invoke<number>("get_side_gap").then((g) => (gap.current = g)).catch(() => {});
  }, []);

  const send = (value: number, save: boolean) => invoke("set_side_gap", { gap: value, save }).catch(() => {});

  return (
    <div
      className={`resize-grip resize-grip--${side}`}
      title="Drag to resize the bar · double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { id: e.pointerId, x: e.screenX, gap: gap.current };
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s || s.id !== e.pointerId) return;
        // Screen x stays put while the window itself moves under the pointer.
        const width = window.screen.width || 1;
        const dx = e.screenX - s.x;
        const px = s.gap * width + (side === "left" ? dx : -dx);
        next.current = Math.min(0.3, Math.max(0, px / width));
        if (!frame.current) {
          frame.current = requestAnimationFrame(() => {
            frame.current = 0;
            send(next.current, false);
          });
        }
      }}
      onPointerUp={(e) => {
        const s = start.current;
        if (!s || s.id !== e.pointerId) return;
        start.current = null;
        if (next.current !== s.gap) {
          gap.current = next.current;
          send(gap.current, true);
        }
      }}
      onPointerCancel={() => (start.current = null)}
      onDoubleClick={() => {
        gap.current = next.current = DEFAULT_SIDE_GAP;
        send(DEFAULT_SIDE_GAP, true);
      }}
      onContextMenu={(e) => e.stopPropagation()}
    />
  );
}

/** An item being dragged along the bar. */
type WidgetDrag = { kind: string; pointerId: number; startX: number; dx: number; active: boolean; target: Zone };

/** The bar: Start and apps on the left, then everything else — widgets, the
 *  app tray, battery and clock — in three zones (after the apps, middle,
 *  right end). Drag any of them along the bar to put it anywhere, in any order. */
export default function App() {
  const { edge } = useEdge();
  const [look] = useAppearance();
  const saved = useWidgets();
  // A drop shows at once; the saved list replaces it when it comes back.
  const [pending, setPending] = useState<WidgetPlace[] | null>(null);
  useEffect(() => setPending(null), [saved]);
  const widgets = pending ?? saved;

  const bar = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<WidgetDrag | null>(null);
  const dragRef = useRef<WidgetDrag | null>(null);
  const justDragged = useRef(false);

  // Slide in from the screen edge once, like the site dock (1.4s easing).
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setShown(true), 60);
    return () => window.clearTimeout(id);
  }, []);

  /** Which part of the bar the pointer is over: thirds of its width. */
  const zoneAt = (x: number): Zone => {
    const r = bar.current?.getBoundingClientRect();
    if (!r) return "right";
    const f = (x - r.left) / r.width;
    return f < 1 / 3 ? "left" : f < 2 / 3 ? "center" : "right";
  };

  const down = (e: React.PointerEvent<HTMLDivElement>, w: WidgetPlace) => {
    if (e.button !== 0 || dragRef.current) return;
    dragRef.current = { kind: w.kind, pointerId: e.pointerId, startX: e.clientX, dx: 0, active: false, target: w.zone };
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    if (!d.active) {
      if (Math.abs(dx) < 6) return; // a click, not a drag
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    dragRef.current = { ...d, dx, active: true, target: zoneAt(e.clientX) };
    setDrag(dragRef.current);
  };
  const up = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setDrag(null);
    if (!d.active || cancelled) return;
    justDragged.current = true;
    window.setTimeout(() => (justDragged.current = false), 0);

    // Before the first widget in the target zone whose middle is right of the pointer.
    const zone = zoneAt(e.clientX);
    const others = [...(bar.current?.querySelectorAll<HTMLElement>(`[data-zone="${zone}"] [data-widget]`) ?? [])]
      .filter((el) => el.dataset.widget !== d.kind);
    const before =
      others.find((el) => {
        const r = el.getBoundingClientRect();
        return r.left + r.width / 2 > e.clientX;
      })?.dataset.widget ?? null;

    const moved = widgets.find((w) => w.kind === d.kind);
    if (!moved) return;
    const rest = widgets.filter((w) => w.kind !== d.kind);
    const at = before ? rest.findIndex((w) => w.kind === before) : -1;
    rest.splice(at < 0 ? rest.length : at, 0, { ...moved, zone });
    setPending(rest);
    invoke("move_widget", { kind: d.kind, zone, before }).catch(() => setPending(null));
  };

  const zone = (z: Zone) => {
    const here = widgets.filter((w) => w.zone === z);
    const cls = ["zone", `zone--${z}`, drag && "is-dropping", drag?.target === z && "is-target"]
      .filter(Boolean)
      .join(" ");
    if (!here.length && !drag) return null;
    return (
      <div className={cls} data-zone={z}>
        {here.map((w) => {
          const View = ITEM_VIEWS[w.kind];
          const dragging = drag?.kind === w.kind;
          return (
            <div
              key={w.kind}
              data-widget={w.kind}
              className={`slot widget${dragging ? " is-dragging" : ""}`}
              style={dragging ? { translate: `${drag.dx}px 0` } : undefined}
              onPointerDown={(e) => down(e, w)}
              onPointerMove={move}
              onPointerUp={(e) => up(e)}
              onPointerCancel={(e) => up(e, true)}
              onLostPointerCapture={(e) => up(e, true)}
              onClickCapture={(e) => {
                // The release of a drag isn't a click on the widget's buttons.
                if (justDragged.current) {
                  e.stopPropagation();
                  e.preventDefault();
                }
              }}
            >
              {View && <View />}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div
      className={[
        "stage dock-shell",
        `stage--${edge}`,
        edge === "top" ? "from-top" : "from-bottom",
        !shown && "is-out",
        !look.app_tiles && "bare-apps",
        look.app_spacing === "compact" && "compact-apps",
      ]
        .filter(Boolean)
        .join(" ")}
      data-style={look.style}
      style={{ "--focus": look.accent } as React.CSSProperties}
      onContextMenu={(e) => {
        e.preventDefault();
        invoke("show_menu");
      }}
    >
      <LiquidGlass filterId="arcbar-bar-glass" radius={22} className="bar-glass" fallbackBackground="var(--slab)">
        <div className={`bar${drag ? " is-moving-widget" : ""}`} ref={bar}>
          <div className="slot">
            <StartWidget />
          </div>
          <div className="slot">
            <AppsWidget />
          </div>
          {zone("left")}
          <div className="spacer" />
          {zone("center")}
          <div className="spacer" />
          {zone("right")}
        </div>
      </LiquidGlass>
      <ResizeGrip side="left" />
      <ResizeGrip side="right" />
    </div>
  );
}

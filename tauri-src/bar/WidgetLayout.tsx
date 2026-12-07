import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { builtinWidgets } from "../../widgets/catalog";
import { useWidgetState } from "../../widgets/useWidgetState";
import { WidgetView } from "../../widgets/WidgetView";
import type { WidgetPlace, Zone } from "../../widgets/types";

/**
 * Widgets sit packed together at the end of the bar, with no gaps between
 * them. Dragging one works like the app row (Taskbar.tsx): the widget follows
 * the pointer exactly, the row re-lays itself live as it passes its
 * neighbours, and everything else glides to its new place. On release the
 * widget settles into its gap; Escape or a lost pointer puts it back where it
 * started.
 */

type Drag = {
  kind: string;
  pointerId: number;
  startX: number;
  /** Pointer x minus the widget's left edge when the press began. */
  grab: number;
  x: number;
  active: boolean;
};

const NO_WIDGETS: WidgetPlace[] = [];
/** Every widget sits in this one zone (settings normalize older layouts). */
const ZONE: Zone = "right";
const GLIDE = { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

export function WidgetLayout({ children }: { children: ReactNode }) {
  const state = useWidgetState();
  const saved = state?.layout ?? NO_WIDGETS;
  // A drop waiting for the saved layout to catch up.
  const [pending, setPending] = useState<WidgetPlace[] | null>(null);
  // The layout while a drag is on: re-placed live as the pointer moves.
  const [live, setLive] = useState<WidgetPlace[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const justDragged = useRef(false);
  const slots = useRef(new Map<string, HTMLDivElement>());
  // Where each widget was on screen before the bar re-laid itself.
  const flipFrom = useRef<Map<string, number> | null>(null);
  const layout = live ?? pending ?? saved;
  const definitions = new Map([...builtinWidgets, ...(state?.installed ?? [])].map((widget) => [widget.id, widget]));

  useEffect(() => {
    setPending(null);
    const active = dragRef.current;
    if (active && !saved.some(({ kind }) => kind === active.kind)) {
      dragRef.current = null;
      setDragging(null);
      setLive(null);
    }
  }, [saved]);

  /** Left edge as laid out, ignoring any translate or running glide. */
  const laidLeft = (el: HTMLElement) => {
    const parent = el.offsetParent as HTMLElement | null;
    return el.offsetLeft + (parent ? parent.getBoundingClientRect().left + parent.clientLeft : 0);
  };

  const snapshot = () => new Map([...slots.current].map(([kind, el]) => [kind, el.getBoundingClientRect().left]));

  /** Keep the dragged widget under the pointer, wherever the bar put it. */
  const follow = () => {
    const d = dragRef.current;
    const el = d && slots.current.get(d.kind);
    if (!d || !el || !d.active) return;
    el.style.translate = `${d.x - d.grab - laidLeft(el)}px 0`;
  };

  // After each re-layout: glide the others from where they were, and put the
  // dragged one back under the pointer before the frame paints.
  useLayoutEffect(() => {
    const from = flipFrom.current;
    flipFrom.current = null;
    const active = dragRef.current?.active ? dragRef.current.kind : null;
    if (from) {
      for (const [kind, el] of slots.current) {
        if (kind === active) continue;
        const before = from.get(kind);
        if (before === undefined) continue;
        const delta = before - el.getBoundingClientRect().left;
        if (Math.abs(delta) < 0.5) continue;
        el.animate([{ translate: `${delta}px 0` }, { translate: "0px 0" }], GLIDE);
      }
    }
    follow();
  });

  /** Where the dragged widget belongs for pointer `x`: before the first widget whose middle is past it. */
  const placeAt = (current: WidgetPlace[], kind: string, x: number): WidgetPlace[] => {
    const rest = current.filter((place) => place.kind !== kind);
    const at = rest.findIndex((place) => {
      const el = slots.current.get(place.kind);
      return !!el && laidLeft(el) + el.offsetWidth / 2 > x;
    });
    rest.splice(at < 0 ? rest.length : at, 0, { kind, zone: ZONE });
    return rest;
  };

  const same = (a: WidgetPlace[], b: WidgetPlace[]) =>
    a.length === b.length && a.every((place, i) => place.kind === b[i].kind && place.zone === b[i].zone);

  const down = (event: PointerEvent<HTMLDivElement>, widget: WidgetPlace) => {
    if (event.button !== 0 || dragRef.current) return;
    const slot = slots.current.get(widget.kind);
    if (!slot) return;
    // Capture on the pressed control so a short press still clicks that control.
    const target = event.target instanceof Element ? event.target : event.currentTarget;
    target.setPointerCapture(event.pointerId);
    dragRef.current = {
      kind: widget.kind,
      pointerId: event.pointerId,
      startX: event.clientX,
      grab: event.clientX - laidLeft(slot),
      x: event.clientX,
      active: false,
    };
  };

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!(event.buttons & 1)) return up(event, true);
    if (!current.active && Math.abs(event.clientX - current.startX) < 5) return;
    const starting = !current.active;
    current.x = event.clientX;
    current.active = true;
    if (starting) {
      // Hand the pointer to the bar: re-laying the row can move this widget's
      // element in the DOM, and an element that moves loses its capture.
      bar.current?.setPointerCapture(event.pointerId);
      setDragging(current.kind);
      setLive(layout);
    }
    const base = live ?? layout;
    const next = placeAt(base, current.kind, event.clientX);
    if (!same(next, base)) {
      flipFrom.current = snapshot();
      setLive(next);
    } else {
      follow();
    }
  };

  const up = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (!current.active) return;
    justDragged.current = true;
    window.setTimeout(() => { justDragged.current = false; }, 0);

    // The dragged widget settles from under the pointer into its place.
    const el = slots.current.get(current.kind);
    flipFrom.current = snapshot();
    if (el) el.style.translate = "";
    setDragging(null);
    const final = live;
    setLive(null);
    if (cancelled || !final || same(final, pending ?? saved)) return;

    const index = final.findIndex(({ kind }) => kind === current.kind);
    const before = final[index + 1]?.kind ?? null;
    setPending(final);
    void invoke("move_widget", { kind: current.kind, zone: ZONE, before }).catch(() => {
      setPending((value) => (value === final ? null : value));
    });
  };

  // Escape cancels a drag, putting the widget back.
  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: KeyboardEvent) => {
      const current = dragRef.current;
      if (event.key !== "Escape" || !current) return;
      dragRef.current = null;
      const el = slots.current.get(current.kind);
      flipFrom.current = snapshot();
      if (el) el.style.translate = "";
      setDragging(null);
      setLive(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dragging]); // eslint-disable-line react-hooks/exhaustive-deps

  const widgets = layout.map((place) => {
    const widget = definitions.get(place.kind);
    if (!widget) return null;
    return (
      <div
        key={place.kind}
        ref={(el) => {
          if (el) slots.current.set(place.kind, el);
          else slots.current.delete(place.kind);
        }}
        data-widget={place.kind}
        className={`slot widget${dragging === place.kind ? " is-dragging" : ""}`}
        onPointerDown={(event) => down(event, place)}
        onClickCapture={(event) => {
          if (!justDragged.current) return;
          event.stopPropagation();
          event.preventDefault();
        }}
      >
        <WidgetView widget={widget} />
      </div>
    );
  });

  return (
    <div
      className={`bar${dragging ? " is-moving-widget" : ""}`}
      ref={bar}
      // Pointer events from the pressed widget bubble here, and once a drag
      // starts the bar captures the pointer itself.
      onPointerMove={move}
      onPointerUp={(event) => up(event)}
      onPointerCancel={(event) => up(event, true)}
      onLostPointerCapture={(event) => {
        // The pressed control giving the pointer to the bar isn't a cancel.
        if (event.target !== bar.current && dragRef.current?.active) return;
        up(event, true);
      }}
    >
      {children}
      <div className="spacer" />
      {layout.length > 0 && <div className="zone" data-zone={ZONE}>{widgets}</div>}
    </div>
  );
}

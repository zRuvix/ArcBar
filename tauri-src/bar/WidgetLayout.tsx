import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { builtinWidgets } from "../../widgets/catalog";
import { useWidgetState } from "../../widgets/useWidgetState";
import { WidgetView } from "../../widgets/WidgetView";
import type { WidgetPlace, Zone } from "../../widgets/types";

/**
 * Widgets sit in three zones (after the apps, the middle, before the tray).
 * Dragging one works like the app row (Taskbar.tsx): the widget follows the
 * pointer exactly, the bar re-lays itself live as it passes its neighbours (or
 * crosses into another zone), and everything else glides to its new place.
 * On release the widget settles into its gap; Escape or a lost pointer puts
 * it back where it started.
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
const ZONES: Zone[] = ["left", "center", "right"];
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

  const zoneAt = (x: number): Zone => {
    const element = bar.current;
    if (!element) return "right";
    for (const zone of element.querySelectorAll<HTMLElement>("[data-zone]")) {
      const rect = zone.getBoundingClientRect();
      if (rect.width > 0 && x >= rect.left && x < rect.right) return zone.dataset.zone as Zone;
    }
    const bounds = element.getBoundingClientRect();
    const fraction = (x - bounds.left) / bounds.width;
    return fraction < 1 / 3 ? "left" : fraction < 2 / 3 ? "center" : "right";
  };

  /** Where the dragged widget belongs for pointer `x`: its zone, and the widget it goes before. */
  const placeAt = (current: WidgetPlace[], kind: string, x: number): WidgetPlace[] => {
    const zone = zoneAt(x);
    const before = current.find((place) => {
      if (place.kind === kind || place.zone !== zone) return false;
      const el = slots.current.get(place.kind);
      if (!el) return false;
      return laidLeft(el) + el.offsetWidth / 2 > x;
    });
    const rest = current.filter((place) => place.kind !== kind);
    const at = before ? rest.indexOf(before) : -1;
    // No neighbour to go before: the end of that zone.
    const end = rest.reduce((last, place, i) => (place.zone === zone ? i + 1 : last), -1);
    const index = at >= 0 ? at : end >= 0 ? end : ZONES.indexOf(zone) <= 0 ? 0 : rest.length;
    rest.splice(index, 0, { kind, zone });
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
    const zone = final[index].zone;
    const before = final.slice(index + 1).find((place) => place.zone === zone)?.kind ?? null;
    setPending(final);
    void invoke("move_widget", { kind: current.kind, zone, before }).catch(() => {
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

  const group = (zone: Zone) => {
    const here = layout.filter((widget) => widget.zone === zone);
    if (!here.length && !dragging) return null;
    const cls = ["zone", `zone--${zone}`, dragging && "is-dropping"].filter(Boolean).join(" ");
    return (
      <div className={cls} data-zone={zone}>
        {here.map((place) => {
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
              onPointerMove={move}
              onPointerUp={(event) => up(event)}
              onPointerCancel={(event) => up(event, true)}
              onLostPointerCapture={(event) => up(event, true)}
              onClickCapture={(event) => {
                if (!justDragged.current) return;
                event.stopPropagation();
                event.preventDefault();
              }}
            >
              <WidgetView widget={widget} />
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className={`bar${dragging ? " is-moving-widget" : ""}`} ref={bar}>
      {children}
      {group("left")}
      <div className="spacer" />
      {group("center")}
      <div className="spacer" />
      {group("right")}
    </div>
  );
}

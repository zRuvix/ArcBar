import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { builtinWidgets } from "../../widgets/catalog";
import { useWidgetState } from "../../widgets/useWidgetState";
import { WidgetView } from "../../widgets/WidgetView";
import type { WidgetPlace, Zone } from "../../widgets/types";

type Drag = { kind: string; pointerId: number; startX: number; dx: number; active: boolean; target: Zone };
const NO_WIDGETS: WidgetPlace[] = [];

export function WidgetLayout({ children }: { children: ReactNode }) {
  const state = useWidgetState();
  const saved = state?.layout ?? NO_WIDGETS;
  const [pending, setPending] = useState<WidgetPlace[] | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const justDragged = useRef(false);
  const layout = pending ?? saved;
  const definitions = new Map([...builtinWidgets, ...(state?.installed ?? [])].map((widget) => [widget.id, widget]));

  useEffect(() => {
    setPending(null);
    const active = dragRef.current;
    if (active && !saved.some(({ kind }) => kind === active.kind)) {
      dragRef.current = null;
      setDrag(null);
    }
  }, [saved]);

  const zoneAt = (x: number): Zone => {
    const element = bar.current;
    if (!element) return "right";
    const bounds = element.getBoundingClientRect();
    for (const zone of element.querySelectorAll<HTMLElement>("[data-zone]")) {
      const rect = zone.getBoundingClientRect();
      if (x >= rect.left && x < rect.right) return zone.dataset.zone as Zone;
    }
    const fraction = (x - bounds.left) / bounds.width;
    return fraction < 1 / 3 ? "left" : fraction < 2 / 3 ? "center" : "right";
  };

  const down = (event: PointerEvent<HTMLDivElement>, widget: WidgetPlace) => {
    if (event.button !== 0 || dragRef.current) return;
    // Capture on the pressed control so a short press still clicks that control.
    const target = event.target instanceof Element ? event.target : event.currentTarget;
    target.setPointerCapture(event.pointerId);
    dragRef.current = {
      kind: widget.kind, pointerId: event.pointerId, startX: event.clientX, dx: 0, active: false, target: widget.zone,
    };
  };

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!(event.buttons & 1)) return up(event, true);
    const dx = event.clientX - current.startX;
    if (!current.active && Math.abs(dx) < 6) return;
    dragRef.current = { ...current, dx, active: true, target: zoneAt(event.clientX) };
    setDrag(dragRef.current);
  };

  const up = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDrag(null);
    if (!current.active) return;
    justDragged.current = true;
    window.setTimeout(() => { justDragged.current = false; }, 0);
    if (cancelled) return;

    const zone = zoneAt(event.clientX);
    const others = [...(bar.current?.querySelectorAll<HTMLElement>(`[data-zone="${zone}"] [data-widget]`) ?? [])];
    const before = others.find((element) => {
      if (element.dataset.widget === current.kind) return false;
      const rect = element.getBoundingClientRect();
      return rect.left + rect.width / 2 > event.clientX;
    })?.dataset.widget ?? null;

    const rest = layout.filter(({ kind }) => kind !== current.kind);
    const at = before ? rest.findIndex(({ kind }) => kind === before) : -1;
    rest.splice(at < 0 ? rest.length : at, 0, { kind: current.kind, zone });
    setPending(rest);
    void invoke("move_widget", { kind: current.kind, zone, before }).catch(() => {
      setPending((value) => value === rest ? null : value);
    });
  };

  const group = (zone: Zone) => {
    const here = layout.filter((widget) => widget.zone === zone);
    if (!here.length && !drag) return null;
    const cls = ["zone", `zone--${zone}`, drag && "is-dropping", drag?.target === zone && "is-target"]
      .filter(Boolean)
      .join(" ");
    return (
      <div className={cls} data-zone={zone}>
        {here.map((place) => {
          const widget = definitions.get(place.kind);
          if (!widget) return null;
          const dragging = drag?.kind === place.kind;
          return (
            <div
              key={place.kind}
              data-widget={place.kind}
              className={`slot widget${dragging ? " is-dragging" : ""}`}
              style={dragging ? { translate: `${drag.dx}px 0` } : undefined}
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
    <div className={`bar${drag ? " is-moving-widget" : ""}`} ref={bar}>
      {children}
      {group("left")}
      <div className="spacer" />
      {group("center")}
      <div className="spacer" />
      {group("right")}
    </div>
  );
}

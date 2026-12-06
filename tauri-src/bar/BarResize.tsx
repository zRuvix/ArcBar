import { useEffect, useRef, type PointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";

type Side = "left" | "right";
type Resize = { pointerId: number; side: Side; startX: number; next: number; lastSent: number };
const DEFAULT_SIDE_GAP = 0.05;

export function BarResize() {
  const gap = useRef<number | null>(null);
  const drag = useRef<Resize | null>(null);
  const frame = useRef(0);
  const saving = useRef(false);
  useEffect(() => {
    invoke<number>("get_side_gap").then((value) => { gap.current = value; }).catch(() => {});
    return () => cancelAnimationFrame(frame.current);
  }, []);

  const send = (value: number, save: boolean) => invoke("set_side_gap", { gap: value, save });
  const save = async (value: number, previous: number) => {
    saving.current = true;
    try {
      await send(value, true);
      gap.current = value;
    } catch {
      await send(previous, false).catch(() => {});
    } finally {
      saving.current = false;
    }
  };

  const start = (event: PointerEvent<HTMLDivElement>, side: Side) => {
    if (event.button !== 0 || gap.current === null || drag.current || saving.current) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId, side, startX: event.screenX, next: gap.current, lastSent: gap.current,
    };
  };

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId || gap.current === null) return;
    if (!(event.buttons & 1)) return finish(event, true);
    const dx = (event.screenX - current.startX) * (current.side === "left" ? 1 : -1);
    current.next = Math.min(0.3, Math.max(0, gap.current + dx / (window.screen.width || 1)));
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      current.lastSent = current.next;
      void send(current.next, false).catch(() => {});
    });
  };

  const finish = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const current = drag.current;
    const previous = gap.current;
    if (!current || current.pointerId !== event.pointerId || previous === null) return;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    if (!cancelled && current.next !== previous) {
      void save(current.next, previous);
    } else if (current.lastSent !== previous) {
      void send(previous, false).catch(() => {});
    }
  };

  return (["left", "right"] as const).map((side) => (
    <div
      key={side}
      className={`resize-grip resize-grip--${side}`}
      title="Drag to resize the bar · double-click to reset"
      onPointerDown={(event) => start(event, side)}
      onPointerMove={move}
      onPointerUp={(event) => finish(event)}
      onPointerCancel={(event) => finish(event, true)}
      onLostPointerCapture={(event) => finish(event, true)}
      onDoubleClick={() => {
        if (gap.current !== null && !saving.current) void save(DEFAULT_SIDE_GAP, gap.current);
      }}
      onContextMenu={(event) => event.stopPropagation()}
    />
  ));
}

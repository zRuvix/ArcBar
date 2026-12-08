import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "glisse";
import { useAppearance, useEdge, usePopupEvent } from "../../shared/hooks";
import { useWallpaperBackdrop } from "../../shared/wallpaper";
import { toastIn, toastOut, type Toward } from "./motion";
import "../../bar/themes.css";
import "./Toasts.css";

/** A notification as notifications.rs sends it. */
type Note = { order: number; aumid: string; app: string; icon: string | null; title: string; body: string; time: number };

/** How long a toast stays, unless the pointer is resting on the stack. */
const LIFE_MS = 6000;
/** At most this many at once; older ones make room. */
const MAX = 3;

/**
 * Arcbar's notification toasts at the bar's right end, newest nearest the
 * bar. Each is its own card of glass in the bar's theme (the frosted
 * wallpaper under the theme's tint), in a see-through window. Cards arrive
 * and leave with one motion, forwards and backwards (motion.ts): squeezed out
 * of the bar like a drop, and drawn back into it.
 *
 * Each fades after a few seconds (a thin accent line runs down while it
 * waits; resting the pointer on the stack pauses it). Click a toast to open
 * its app, × to dismiss it. Windows still keeps every notification in its
 * notification centre and the Today panel.
 */
export default function Toasts() {
  const [look] = useAppearance();
  const { edge } = useEdge();
  const [notes, setNotes] = useState<Note[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const wall = useWallpaperBackdrop(true);
  const toward: Toward = edge === "bottom" ? 1 : -1;

  usePopupEvent<Note>("toast", (note) =>
    setNotes((list) => {
      const next = [note, ...list.filter((n) => n.order !== note.order)];
      // Too many: the oldest leaves the way the others do.
      next.slice(MAX).forEach((old) => window.setTimeout(() => dismiss(old.order)));
      return next;
    }),
  );

  const leaving = useRef(new Set<number>());
  const dismiss = (order: number) => {
    if (leaving.current.has(order)) return;
    leaving.current.add(order);
    const slot = root.current?.querySelector<HTMLElement>(`[data-order="${order}"]`);
    void (slot ? toastOut(slot, toward) : Promise.resolve()).then(() => {
      leaving.current.delete(order);
      setNotes((list) => list.filter((n) => n.order !== order));
    });
  };

  // Fit the window to the stack after every change, and while cards come
  // and go so the window follows them; 0 hides it.
  const count = useRef(0);
  count.current = notes.length;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const fit = () => {
      const height = count.current ? Math.ceil(el.getBoundingClientRect().height) : 0;
      invoke("fit_toasts", { width: el.offsetWidth, height }).catch(() => {});
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [notes]);

  return (
    <div
      ref={root}
      className={`toasts toasts--${edge}`}
      style={{ ...wall, "--accent": look.accent, "--life": `${LIFE_MS}ms` } as CSSProperties}
    >
      {notes.map((n) => (
        <ToastCard
          key={n.order}
          note={n}
          style={look.style}
          plain={!wall}
          toward={toward}
          onOpen={() => {
            invoke("open_toast", { aumid: n.aumid }).catch(() => {});
            dismiss(n.order);
          }}
          onDismiss={() => dismiss(n.order)}
        />
      ))}
    </div>
  );
}

function ToastCard({
  note: n,
  style,
  plain,
  toward,
  onOpen,
  onDismiss,
}: {
  note: Note;
  style: string;
  plain: boolean;
  toward: Toward;
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });

  // Arrive, before the first paint so it never flashes at full size.
  useLayoutEffect(() => {
    if (slot.current) toastIn(slot.current, toward);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Where the card sits in the window, so its wallpaper lines up with the
  // desktop behind it (layout offsets: unaffected by the motion's transforms).
  useLayoutEffect(() => {
    const card = slot.current?.firstElementChild as HTMLElement | null;
    if (!card) return;
    const place = () => {
      let x = 0;
      let y = 0;
      for (let el: HTMLElement | null = card; el; el = el.offsetParent as HTMLElement | null) {
        x += el.offsetLeft;
        y += el.offsetTop;
      }
      setAt((old) => (old.x === x && old.y === y ? old : { x, y }));
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(document.body);
    return () => observer.disconnect();
  });

  return (
    <div ref={slot} className="toast-slot" data-order={n.order}>
      <div
        className={`toast theme-surface${plain ? " is-plain" : ""}`}
        data-style={style}
        style={{ "--card-x": `${at.x}px`, "--card-y": `${at.y}px` } as CSSProperties}
        role="button"
        tabIndex={0}
        title={`Open ${n.app}`}
        onClick={onOpen}
        onKeyDown={(e) => e.key === "Enter" && onOpen()}
      >
        {n.icon ? (
          <img className="t-icon" src={n.icon} alt="" draggable={false} />
        ) : (
          <span className="t-icon t-letter">{n.app.charAt(0).toUpperCase()}</span>
        )}
        <span className="t-text">
          <span className="t-app">
            {n.app}
            <span className="t-now">now</span>
          </span>
          <span className="t-title">{n.title}</span>
          {n.body && <span className="t-body">{n.body}</span>}
        </span>
        <Button
          size="sm"
          className="t-close"
          aria-label="Dismiss"
          title="Dismiss"
          icon={
            <svg viewBox="0 0 12 12" aria-hidden fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round">
              <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
            </svg>
          }
          onClick={(e) => {
            e.stopPropagation();
            onDismiss();
          }}
        />
        {/* The time left; when it runs out, the toast goes. */}
        <span className="t-life" onAnimationEnd={onDismiss} />
      </div>
    </div>
  );
}

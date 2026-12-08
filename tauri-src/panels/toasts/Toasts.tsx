import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, Glass } from "glisse";
import { useAppearance, useEdge, usePopupEvent } from "../../shared/hooks";
import { leave } from "../../shared/leave";
import "../../bar/themes.css";
import "./Toasts.css";

/** A notification as notifications.rs sends it. */
type Note = { order: number; aumid: string; app: string; icon: string | null; title: string; body: string; time: number };

/** How long a toast stays, unless the pointer is resting on the stack. */
const LIFE_MS = 6000;
/** At most this many at once; older ones make room. */
const MAX = 3;

/**
 * Arcbar's notification toasts: one frosted panel at the bar's right end,
 * newest nearest the bar. Each fades after a few seconds (a thin accent line
 * runs down while it waits; resting the pointer on the panel pauses it).
 * Click a toast to open its app, × to dismiss it. Windows still keeps every
 * notification in its notification centre and the Today panel.
 */
export default function Toasts() {
  const [look] = useAppearance();
  const { edge } = useEdge();
  const [notes, setNotes] = useState<Note[]>([]);
  const root = useRef<HTMLDivElement>(null);

  usePopupEvent<Note>("toast", (note) =>
    setNotes((list) => [note, ...list.filter((n) => n.order !== note.order)].slice(0, MAX)),
  );
  // Dismissing (×, a click, or its time running out) slides the toast out to
  // the side and folds it away (shared/leave.ts) before it's removed.
  const leaving = useRef(new Set<number>());
  const dismiss = (order: number) => {
    if (leaving.current.has(order)) return;
    leaving.current.add(order);
    const item = root.current?.querySelector<HTMLElement>(`[data-order="${order}"]`);
    void leave(item ? [item] : [], { gap: 4 }).then(() => {
      leaving.current.delete(order);
      setNotes((list) => list.filter((n) => n.order !== order));
    });
  };

  // Fit the window to the stack after every change, and while one folds
  // away so the window shrinks with it; 0 hides it.
  const count = useRef(0);
  count.current = notes.length;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const fit = () => {
      const height = count.current ? Math.ceil(el.getBoundingClientRect().height) : 0;
      invoke("fit_toasts", { width: 360, height }).catch(() => {});
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [notes]);

  return (
    <div
      ref={root}
      className={`toasts toasts--${edge} theme-surface`}
      data-style={look.style}
      style={{ "--accent": look.accent, "--life": `${LIFE_MS}ms` } as CSSProperties}
    >
      {notes.map((n) => (
        <Glass
          interactive
          key={n.order}
          data-order={n.order}
          className="toast"
          role="button"
          tabIndex={0}
          title={`Open ${n.app}`}
          onClick={() => {
            invoke("open_toast", { aumid: n.aumid }).catch(() => {});
            dismiss(n.order);
          }}
          onKeyDown={(e) => e.key === "Enter" && (invoke("open_toast", { aumid: n.aumid }).catch(() => {}), dismiss(n.order))}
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
              dismiss(n.order);
            }}
          />
          {/* The time left; when it runs out, the toast goes. */}
          <span className="t-life" onAnimationEnd={() => dismiss(n.order)} />
        </Glass>
      ))}
    </div>
  );
}

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAppearance, useEdge, usePopupEvent } from "../../shared/hooks";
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
  const dismiss = (order: number) => setNotes((list) => list.filter((n) => n.order !== order));

  // Fit the window to the stack after every change; 0 hides it.
  useLayoutEffect(() => {
    const r = root.current?.getBoundingClientRect();
    invoke("fit_toasts", { width: 360, height: notes.length && r ? Math.ceil(r.height) : 0 }).catch(() => {});
  }, [notes]);

  return (
    <div
      ref={root}
      className={`toasts toasts--${edge}`}
      style={{ "--accent": look.accent, "--life": `${LIFE_MS}ms` } as CSSProperties}
    >
      {notes.map((n) => (
        <div
          key={n.order}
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
          <button
            className="t-close"
            aria-label="Dismiss"
            title="Dismiss"
            onClick={(e) => {
              e.stopPropagation();
              dismiss(n.order);
            }}
          >
            <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden>
              <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
            </svg>
          </button>
          {/* The time left; when it runs out, the toast goes. */}
          <span className="t-life" onAnimationEnd={() => dismiss(n.order)} />
        </div>
      ))}
    </div>
  );
}

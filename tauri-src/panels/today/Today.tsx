import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button, Glass } from "glisse";
import { I } from "../../shared/icons";
import { useAppearance, useClock, useEdge, useEvent, usePopupEvent } from "../../shared/hooks";
import { leave } from "../../shared/leave";
import { PanelSurface } from "../../components/PanelSurface";
import "../../bar/Bar.css";
import "../menu/Menu.css";
import "./Today.css";

/** A notification from Windows' store (notifications.rs `Note`). */
type Note = { order: number; aumid: string; app: string; icon: string | null; title: string; body: string; time: number };

/** Notifications cleared here are hidden by their order (Windows keeps its copy). */
const CLEARED_KEY = new URLSearchParams(location.search).get("sim") === "1" ? "arcbar.sim.today.cleared" : "arcbar.today.cleared";
const loadCleared = (): Set<number> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(CLEARED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
};

/**
 * The Today panel (click the clock): the date, a month calendar, and your
 * recent notifications grouped by app. Clicking one opens its app.
 */
export default function Today() {
  const [look] = useAppearance();
  const { edge } = useEdge();
  const now = useClock();
  const [notes, setNotes] = useState<Note[]>([]);
  const [cleared, setCleared] = useState<Set<number>>(loadCleared);
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const root = useRef<HTMLDivElement>(null);
  const showNext = useRef(false);
  const [opens, setOpens] = useState(0); // each open re-measures, which shows the window
  // Whether the panel is showing: false hides it at once (closed, or about to
  // open); true plays its opening, surface and content together.
  const [open, setOpen] = useState(false);

  const load = () => invoke<Note[]>("get_notes").then(setNotes).catch(() => {});

  // Leaving the panel hides it; it's hidden here too, so the next opening
  // starts from closed rather than flashing the last frame.
  useEffect(() => {
    const onBlur = () => setOpen(false);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);

  useEffect(() => {
    load();
  }, []);

  usePopupEvent("today-opened", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    setOpen(false);
    setMonth(startOfMonth(new Date()));
    // Fresh notifications first (briefly), so the panel opens complete
    // instead of growing while it animates.
    void Promise.race([load(), new Promise((done) => window.setTimeout(done, 250))]).then(() => {
      showNext.current = true;
      setOpens((n) => n + 1);
    });
  });
  // A new notification while the panel is open: show it.
  useEvent("app-notified", () => load());

  const visible = notes.filter((n) => !cleared.has(n.order));
  const groups = useMemo(() => groupByApp(visible), [visible]);

  // Size the window to the content, then show it on the first measure after opening.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const fit = () => {
      const show = showNext.current;
      showNext.current = false;
      const done = invoke("fit_today", { width: el.offsetWidth, height: el.offsetHeight, show });
      // Shown (hidden still): open it on the window's first frame.
      if (show) done.finally(() => requestAnimationFrame(() => setOpen(true)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [notes, cleared, month, opens]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && invoke("toggle_today");
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Clearing slides the app's group (or every group, one after another) out
  // to the side and folds it away (shared/leave.ts); then it's hidden for good.
  const list = useRef<HTMLDivElement>(null);
  const clear = (orders: number[], apps: string[]) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>(".td-group") ?? [])].filter((el) =>
      apps.includes(el.dataset.app ?? ""),
    );
    void leave(items, { gap: 8, stagger: 60 }).then(() => forget(orders));
  };
  // From the latest state: two groups cleared in quick succession both stay
  // cleared, though each commits after its own animation.
  const latestNotes = useRef(notes);
  latestNotes.current = notes;
  const forget = (orders: number[]) => {
    setCleared((current) => {
      const next = new Set(current);
      orders.forEach((o) => next.add(o));
      // Keep only orders Windows still has, so the list doesn't grow forever.
      const kept = [...next].filter((o) => latestNotes.current.some((n) => n.order === o));
      localStorage.setItem(CLEARED_KEY, JSON.stringify(kept));
      return new Set(kept);
    });
  };

  return (
    <PanelSurface
      ref={root}
      open={open}
      edge={edge}
      className={`menu today today--from-${edge}`}
      style={{ "--accent": look.accent } as React.CSSProperties}
    >
      <div className="td-stack">
        <header className="td-date" style={{ "--i": 0 } as React.CSSProperties}>
          <span className="td-weekday">{now.toLocaleDateString([], { weekday: "long" })}</span>
          <span className="td-day">{now.toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" })}</span>
        </header>

        <Calendar month={month} setMonth={setMonth} today={now} />

        <section className="td-notes" style={{ "--i": 2 } as React.CSSProperties}>
          <div className="td-notes-head">
            <span className="td-label">Notifications</span>
            {visible.length > 0 && (
              <Button size="sm" className="td-link" onClick={() => clear(visible.map((n) => n.order), groups.map((g) => g.aumid))}>
                Clear all
              </Button>
            )}
          </div>

          {groups.length === 0 ? (
            <Glass className="td-empty">No new notifications</Glass>
          ) : (
            <div className="td-list" ref={list}>
              {groups.map((g) => (
                <Glass key={g.aumid} className="td-group" data-app={g.aumid}>
                  <div className="td-group-head">
                    {g.icon && <img src={g.icon} alt="" width={16} height={16} draggable={false} />}
                    <span className="td-app">{g.app}</span>
                    <Button
                      size="sm"
                      className="td-x"
                      title={`Clear ${g.app}`}
                      aria-label={`Clear ${g.app}`}
                      icon={<I.Close size={12} />}
                      onClick={() => clear(g.notes.map((n) => n.order), [g.aumid])}
                    />
                  </div>
                  {g.notes.map((n) => (
                    <button key={n.order} className="td-note" onClick={() => invoke("open_note", { aumid: n.aumid })}>
                      <span className="td-note-top">
                        <span className="td-title">{n.title}</span>
                        <span className="td-time">{ago(n.time, now)}</span>
                      </span>
                      {n.body && <span className="td-body">{n.body}</span>}
                    </button>
                  ))}
                </Glass>
              ))}
            </div>
          )}
        </section>

        <Button
          size="sm"
          className="td-link td-system"
          style={{ "--i": 3 } as React.CSSProperties}
          onClick={() => invoke("system_panel", { kind: "notifications" })}
        >
          Open Windows notification centre
        </Button>
      </div>
    </PanelSurface>
  );
}

/* ------------------------------------------------------------------ calendar */

function Calendar({ month, setMonth, today }: { month: Date; setMonth: (d: Date) => void; today: Date }) {
  const days = monthGrid(month);
  const weekdays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => new Date(2023, 0, 1 + i).toLocaleDateString([], { weekday: "narrow" })),
    [],
  );
  const step = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const isCurrent = month.getFullYear() === today.getFullYear() && month.getMonth() === today.getMonth();
  return (
    <Glass className="td-cal" style={{ "--i": 1 } as React.CSSProperties}>
      <div className="td-cal-head">
        <button className="td-month" onClick={() => setMonth(startOfMonth(new Date()))} title="Back to this month">
          {month.toLocaleDateString([], { month: "long", year: "numeric" })}
          {!isCurrent && <span className="td-dot" aria-hidden />}
        </button>
        <span className="td-nav">
          <Button size="sm" title="Previous month" aria-label="Previous month" icon={<I.ChevronLeft size={16} />} onClick={() => step(-1)} />
          <Button size="sm" title="Next month" aria-label="Next month" icon={<I.ChevronRight size={16} />} onClick={() => step(1)} />
        </span>
      </div>
      <div className="td-grid">
        {weekdays.map((w, i) => (
          <span key={`w${i}`} className="td-wd">
            {w}
          </span>
        ))}
        {days.map((d) => {
          const out = d.getMonth() !== month.getMonth();
          const isToday = sameDay(d, today);
          return (
            <span key={d.toISOString()} className={`td-d${out ? " is-out" : ""}${isToday ? " is-today" : ""}`}>
              {d.getDate()}
            </span>
          );
        })}
      </div>
    </Glass>
  );
}

/* ------------------------------------------------------------------ helpers */

function startOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

/** Six weeks starting on the Sunday on or before the 1st. */
function monthGrid(month: Date) {
  const start = new Date(month.getFullYear(), month.getMonth(), 1 - month.getDay());
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function groupByApp(notes: Note[]) {
  const groups: { aumid: string; app: string; icon: string | null; notes: Note[] }[] = [];
  for (const n of notes) {
    const g = groups.find((x) => x.aumid.toLowerCase() === n.aumid.toLowerCase());
    if (g) g.notes.push(n);
    else groups.push({ aumid: n.aumid, app: n.app, icon: n.icon, notes: [n] });
  }
  return groups;
}

/** "now", "5m", "3h", "Yesterday", "Mon", "Dec 2". */
function ago(ms: number, now: Date) {
  const mins = Math.max(0, Math.round((now.getTime() - ms) / 60000));
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const then = new Date(ms);
  if (sameDay(then, now)) return `${Math.floor(mins / 60)}h`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(then, yesterday)) return "Yesterday";
  if (mins < 7 * 24 * 60) return then.toLocaleDateString([], { weekday: "short" });
  return then.toLocaleDateString([], { month: "short", day: "numeric" });
}

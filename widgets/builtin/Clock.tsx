import { invoke } from "@tauri-apps/api/core";
import { useAppearance, useClock } from "../../tauri-src/shared/hooks";
import type { WidgetProps } from "../types";

/** Short weekday (SUN, MON…) over the date, then the time. Click: the Today
 *  panel (calendar + notifications), or Windows' notification centre if
 *  that's chosen in Settings. */
export function ClockWidget({ demo }: WidgetProps) {
  return demo ? <ClockFace now={DEMO_TIME} /> : <LiveClock />;
}

/** The Settings preview's clock: a fixed time, no timer running. */
const DEMO_TIME = new Date(2026, 0, 4, 9, 41);

function LiveClock() {
  const now = useClock();
  const openToday = useOpenToday();
  return <ClockFace now={now} onClick={openToday} />;
}

/** What clicking any clock does: Arcbar's Today panel, or Windows'
 *  notification centre if that's chosen in Settings. */
export function useOpenToday() {
  const [look] = useAppearance();
  return () => (look.own_panel ? invoke("toggle_today") : invoke("system_panel", { kind: "notifications" }));
}

function ClockFace({ now, onClick }: { now: Date; onClick?: () => void }) {
  return (
    <button className="cell clock is-button" title={now.toLocaleDateString([], { dateStyle: "full" })} onClick={onClick}>
      <div className="clock-date">
        <span className="eyebrow">{now.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase()}</span>
        <span className="clock-md">{now.toLocaleDateString([], { month: "short", day: "numeric" })}</span>
      </div>
      <span className="clock-time">{now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
    </button>
  );
}

import type { CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { emitTo } from "@tauri-apps/api/event";
import { GITHUB_USER, SETTINGS_GOTO, useFetched, usePref } from "../prefs";
import type { WidgetProps } from "../types";

/**
 * Your GitHub contributions as a small calendar: the last 18 weeks, a dot a
 * day, greener the more you committed that day, today's dot pulsing gently.
 * Read from a public contributions service (no token, public activity only)
 * once an hour. Set your username in Settings › Widgets; click to open your
 * profile.
 */

type Day = { date: string; count: number; level: 0 | 1 | 2 | 3 | 4 };
type Contributions = { total: Record<string, number>; contributions: Day[] };

const WEEKS = 18;

/** The days to draw: whole weeks (Sunday first) up to today. */
function lastWeeks(days: Day[]): (Day | null)[] {
  if (!days.length) return [];
  const today = new Date();
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const end = days.findIndex((d) => d.date === key(today));
  const upto = end >= 0 ? end + 1 : days.length;
  const count = 7 * (WEEKS - 1) + today.getDay() + 1;
  const slice = days.slice(Math.max(0, upto - count), upto);
  return [...Array(Math.max(0, count - slice.length)).fill(null), ...slice];
}

/** A plausible few months, for the Settings preview. */
function demoDays(): Day[] {
  const out: Day[] = [];
  const now = new Date();
  for (let i = 7 * WEEKS; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const wave = (Math.sin(i / 5) + Math.sin(i / 2.3) + 2) / 4;
    const level = (d.getDay() % 6 === 0 ? 0 : Math.min(4, Math.round(wave * 4))) as Day["level"];
    out.push({ date: d.toISOString().slice(0, 10), count: level * 3, level });
  }
  return out;
}

function GitHubMark({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

export function GitHubWidget({ demo }: WidgetProps) {
  const [user] = usePref<string | null>(GITHUB_USER, null);
  const url = user ? `https://github-contributions-api.jogruber.de/v4/${encodeURIComponent(user)}?y=last` : null;
  const { data, failed } = useFetched<Contributions>(url, 60 * 60_000, "arcbar.github.cache", !demo);
  const days = demo ? demoDays() : data?.contributions ?? [];

  if (!demo && !user) {
    return (
      <button
        className="cell widget-pill github-widget is-button is-empty"
        title="Show your GitHub activity: add your username in Settings › Widgets"
        onClick={() => {
          // Open Settings at the GitHub username field.
          void invoke("open_settings_window")
            .then(() => emitTo("settings", SETTINGS_GOTO, "github-user"))
            .catch(() => {});
        }}
      >
        <GitHubMark size={18} />
        <span>Set username</span>
      </button>
    );
  }

  const cells = lastWeeks(days);
  const total = cells.reduce((sum, d) => sum + (d?.count ?? 0), 0);
  const name = demo ? "you" : user!;
  return (
    <button
      className="cell widget-pill github-widget is-button"
      title={
        failed && !data
          ? `Couldn't reach GitHub activity for ${name}`
          : `${total} contributions in the last ${WEEKS} weeks\nOpen github.com/${name}`
      }
      onClick={() => !demo && void openUrl(`https://github.com/${encodeURIComponent(name)}`).catch(() => {})}
    >
      <span className="gh-grid" style={{ "--weeks": WEEKS } as CSSProperties} aria-hidden>
        {cells.map((d, i) => (
          <i key={i} className={`gh-day gh-${d?.level ?? "none"}${i === cells.length - 1 ? " is-today" : ""}`} />
        ))}
      </span>
    </button>
  );
}

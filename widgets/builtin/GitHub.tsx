import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { emitTo } from "@tauri-apps/api/event";
import { GITHUB_USER, SETTINGS_GOTO, useFetched, usePref } from "../prefs";
import type { WidgetProps } from "../types";

/**
 * Your GitHub contributions, small: today's, this week's and your streak on
 * one line, and under it the last 24 days as two rows of rounded squares,
 * greener the more you contributed (today at the end of the bottom row).
 * Read from a public contributions service (no token, public activity only)
 * once an hour. Set your username with the gear on its tile in Settings ›
 * Widgets; click to open your profile.
 */

type Day = { date: string; count: number; level: 0 | 1 | 2 | 3 | 4 };
type Contributions = { total: Record<string, number>; contributions: Day[] };

/** Squares shown: two rows of twelve. */
const DAYS = 24;

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Every day up to and including today, oldest first. */
function upToToday(days: Day[]): Day[] {
  const end = days.findIndex((d) => d.date === dayKey(new Date()));
  return end >= 0 ? days.slice(0, end + 1) : days;
}

/** Today's count, the last 7 days' and the streak: days in a row with any,
 *  up to today (or yesterday, while today has none yet). */
function stats(days: Day[]) {
  const today = days[days.length - 1]?.count ?? 0;
  const week = days.slice(-7).reduce((sum, d) => sum + d.count, 0);
  let streak = 0;
  for (let i = days.length - 1 - (today ? 0 : 1); i >= 0 && days[i].count > 0; i--) streak++;
  return { today, week, streak };
}

/** A plausible few months, for the Settings preview. */
function demoDays(): Day[] {
  const out: Day[] = [];
  const now = new Date();
  for (let i = DAYS + 30; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const wave = (Math.sin(i / 5) + Math.sin(i / 2.3) + 2) / 4;
    const level = (i === 9 || i === 17 ? 0 : Math.max(1, Math.min(4, Math.round(wave * 4)))) as Day["level"];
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
            .then(() => emitTo("settings", SETTINGS_GOTO, "github"))
            .catch(() => {});
        }}
      >
        <GitHubMark size={18} />
        <span>Set username</span>
      </button>
    );
  }

  const upto = upToToday(days);
  const cells: (Day | null)[] = [...Array(Math.max(0, DAYS - upto.length)).fill(null), ...upto.slice(-DAYS)];
  const { today, week, streak } = stats(upto);
  const name = demo ? "you" : user!;
  return (
    <button
      className="cell widget-pill github-widget is-button"
      title={
        failed && !data
          ? `Couldn't reach GitHub activity for ${name}`
          : `${today} today · ${week} this week · ${streak}-day streak\nOpen github.com/${name}`
      }
      onClick={() => !demo && void openUrl(`https://github.com/${encodeURIComponent(name)}`).catch(() => {})}
    >
      <span className="gh-stats">
        <span>
          <b>{today}</b> today
        </span>
        <span>
          <b>{week}</b> week
        </span>
        <span className="gh-streak">
          <span aria-hidden>🔥</span>
          <b>{streak}</b> streak
        </span>
      </span>
      <span className="gh-grid" aria-hidden>
        {cells.map((d, i) => (
          <i key={i} className={`gh-day gh-${d?.level ?? "none"}${i === cells.length - 1 ? " is-today" : ""}`} />
        ))}
      </span>
    </button>
  );
}
